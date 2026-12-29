export const dynamic = "force-dynamic";

import { MAX_FACULTY_PER_SUBJECT } from "@/lib/teaching/facultyCap";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { notify } from "@/lib/notify";
import {
  getHodDepartmentScope, canHodEditDepartment, canHodManageAssignment, facultyManageableDepartmentNames, getDepartmentTreeNames,
} from "@/lib/departments/scope";
import { canHodEditDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { matchesCurrentSemester, resolveRequestedSemester } from "@/lib/college/semester";
import { loadCompletedSemesterLockError } from "@/lib/teaching/assignmentSemester";
import { isFacultyAvailable } from "@/types";
import type { Department, TeachingAssignment } from "@/types";

/** A department, its sub-departments and its parent - the faculty a lender of that department may allocate. */
async function candidateDepartmentNames(db: FirebaseFirestore.Firestore, collegeId: string, name: string, parentId?: string): Promise<string[]> {
  const names = await getDepartmentTreeNames(db, collegeId, name);
  if (parentId) {
    const parentName = (await db.collection("colleges").doc(collegeId).collection("departments").doc(parentId).get()).data()?.name as string | undefined;
    if (parentName && !names.includes(parentName)) names.push(parentName);
  }
  return names;
}

// Replace Faculty through another department: the section's HOD / Timetable Incharge names the department and the
// faculty member they want on an EXISTING assignment; that department's HOD (or Incharge) accepts it on Assignment
// Requests (PATCH [id] allocate), which moves the same assignment to them - lib/teaching/replaceFaculty.ts.
async function createReplaceRequest(
  session: { uid: string; role: string; collegeId: string },
  body: { replaceAssignmentId?: string; targetDepartmentId?: string; targetDepartmentIds?: string[]; proposedFacultyId?: string; reason?: string },
) {
  const assignmentId = body.replaceAssignmentId ?? "";
  const targetDepartmentId = body.targetDepartmentId ?? body.targetDepartmentIds?.[0] ?? "";
  const proposedFacultyId = typeof body.proposedFacultyId === "string" ? body.proposedFacultyId.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
  if (!targetDepartmentId) return NextResponse.json({ error: "Select the department." }, { status: 400 });
  if (!proposedFacultyId) return NextResponse.json({ error: "Select the faculty member who will teach this subject." }, { status: 400 });

  const db = getAdminDb();
  const college = db.collection("colleges").doc(session.collegeId);
  const [assignmentSnap, deptSnap, facultySnap] = await Promise.all([
    college.collection("teachingAssignments").doc(assignmentId).get(),
    college.collection("departments").doc(targetDepartmentId).get(),
    college.collection("facultyMembers").doc(proposedFacultyId).get(),
  ]);
  if (!assignmentSnap.exists) return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
  if (!deptSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
  if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
  const assignment = assignmentSnap.data() as TeachingAssignment;
  const dept = deptSnap.data() as { name: string; hodUid?: string; parentDepartmentId?: string };
  const faculty = facultySnap.data() as { department?: string; status?: string; legalName?: string; honorific?: string };
  if (!assignment.sectionId) return NextResponse.json({ error: "Only a section's teaching assignment can have its faculty replaced." }, { status: 400 });
  if (assignment.isPast) return NextResponse.json({ error: "This is a record of past teaching. It cannot be changed here." }, { status: 409 });
  const completedError = await loadCompletedSemesterLockError(db, session.collegeId, assignment);
  if (completedError) return NextResponse.json({ error: completedError }, { status: 409 });

  // Same people who may replace the faculty directly.
  if (session.role === "HOD") {
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    const [deptsSnap, courseSnap] = await Promise.all([
      college.collection("departments").get(),
      assignment.courseId ? college.collection("courses").doc(assignment.courseId).get() : Promise.resolve(null),
    ]);
    const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
    const catalogId = (courseSnap?.data() as { catalogId?: string } | undefined)?.catalogId;
    if (!(await canHodManageAssignment(db, session.collegeId, scope, allDepartments, assignment, catalogId))) {
      return NextResponse.json({ error: "You can only change assignments in your own department, its sub-departments, a year your department manages, or one of your own faculty's assignments elsewhere." }, { status: 403 });
    }
  } else {
    const ok = assignment.courseId && assignment.year != null
      && await isTimetableIncharge(db, session.collegeId, session.uid, assignment.courseId, assignment.year);
    if (!ok) return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
  }

  if (proposedFacultyId === assignment.facultyId) return NextResponse.json({ error: "Select a different faculty member." }, { status: 400 });
  const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId: proposedFacultyId });
  if (officeOnly) return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
  if (!isFacultyAvailable(faculty.status)) return NextResponse.json({ error: "This faculty member is not currently available for teaching assignments." }, { status: 409 });
  const allowed = await candidateDepartmentNames(db, session.collegeId, dept.name, dept.parentDepartmentId);
  if (!allowed.includes(faculty.department ?? "")) {
    return NextResponse.json({ error: `This faculty member is not in ${dept.name}.` }, { status: 400 });
  }
  const pending = await college.collection("facultyAssignmentRequests")
    .where("replaceAssignmentId", "==", assignmentId).where("status", "==", "PENDING").limit(1).get();
  if (!pending.empty) {
    const to = (pending.docs[0].data() as { targetDepartmentName?: string }).targetDepartmentName ?? "a department";
    return NextResponse.json({ error: `A request to replace this faculty is already pending with ${to}. Withdraw it first.` }, { status: 409 });
  }

  const requesterName = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "HOD";
  const proposedName = facultyDisplayName(faculty);
  const now = new Date();
  const ref = college.collection("facultyAssignmentRequests").doc();
  await ref.set({
    collegeId: session.collegeId,
    courseId: assignment.courseId ?? "",
    courseName: assignment.courseName ?? "",
    year: assignment.year ?? null,
    sectionId: assignment.sectionId,
    sectionName: assignment.sectionName ?? "",
    requestingDepartment: assignment.department ?? "",
    subjectId: assignment.subjectId,
    subjectName: assignment.subjectName ?? "",
    subjectCode: assignment.subjectCode ?? "",
    hoursPerWeek: assignment.hoursPerWeek ?? 0,
    targetDepartmentId,
    targetDepartmentName: dept.name,
    requestedBy: session.uid,
    requestedByName: requesterName,
    status: "PENDING",
    replaceAssignmentId: assignmentId,
    replaceFromFacultyId: assignment.facultyId,
    replaceFromFacultyName: assignment.facultyName ?? "",
    proposedFacultyId,
    proposedFacultyName: proposedName,
    ...(reason ? { reason } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await college.collection("auditLogs").add({
    collegeId: session.collegeId,
    action: "FACULTY_REPLACEMENT_REQUESTED",
    performedBy: session.uid,
    performedByName: requesterName,
    targetId: ref.id,
    details: {
      subjectName: assignment.subjectName, sectionName: assignment.sectionName, targetDepartment: dept.name,
      fromFacultyName: assignment.facultyName, proposedFacultyName: proposedName, ...(reason ? { reason } : {}),
    },
    timestamp: now,
  });
  if (dept.hodUid) {
    await notify(
      db, session.collegeId, dept.hodUid, "FACULTY_ASSIGNMENT_REQUESTED", "Faculty replacement requested",
      `${requesterName} asked for ${proposedName} (${dept.name}) to teach ${assignment.subjectName} (${assignment.courseName ?? ""}, Section ${assignment.sectionName ?? ""}) in place of ${assignment.facultyName ?? "the current faculty"}`,
      "/hod/assignment-requests",
    );
  }
  return NextResponse.json({ id: ref.id, created: [{ id: ref.id, departmentName: dept.name }], skipped: [] }, { status: 201 });
}

// Lets an HOD ask an unrelated department (one they have no direct
// own/managed/feeder access to - see college/faculty/route.ts) to lend a
// faculty member for a subject on one of their own sections, instead of
// leaving it permanently unstaffed. The target department's HOD, or a
// Timetable Incharge for any course-year in that department, fulfills or
// declines it via PATCH /[id] (see isTimetableInchargeForDepartment there).
//
// A Timetable Incharge (see TimetableIncharge in src/types/core.ts) can send
// these too, for their own delegated course-year.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS", "PANEL_MEMBER", "COLLEGE_STAFF",
    );
    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("facultyAssignmentRequests");

    // ?candidatesFor=<departmentId>: the faculty a Replace Faculty request may name in that department (its
    // sub-departments and parent too - the lender may allocate from the same set). Names only.
    const candidatesFor = new URL(request.url).searchParams.get("candidatesFor");
    if (candidatesFor) {
      const college = db.collection("colleges").doc(session.collegeId);
      const dept = (await college.collection("departments").doc(candidatesFor).get()).data() as { name?: string; parentDepartmentId?: string } | undefined;
      if (!dept?.name) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
      const names = await candidateDepartmentNames(db, session.collegeId, dept.name, dept.parentDepartmentId);
      const snap = await college.collection("facultyMembers").where("department", "in", names.slice(0, 30)).get();
      const faculty = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as { legalName?: string; honorific?: string; employeeId?: string; department?: string; designation?: string; status?: string }) }))
        .filter((f) => isFacultyAvailable(f.status))
        .map(({ id, legalName, honorific, employeeId, department, designation }) => ({ id, legalName, honorific, employeeId, department, designation }))
        .sort((a, b) => facultyDisplayName(a).localeCompare(facultyDisplayName(b)));
      // A department's people in its arranged order (Arrange Order on Staff Profiles); departments side by side.
      return NextResponse.json({ faculty: await arrangeFacultyRows(db, session.collegeId, faculty, (f) => ({ department: f.department, facultyId: f.id })) });
    }

    if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      // Every department this uid is Timetable Incharge for (any course-year)
      // - fulfilling an incoming request isn't tied to one specific
      // course-year, so this is broader than isTimetableIncharge's own
      // single-course-year check (see isTimetableInchargeForDepartment).
      const inchargeSnap = await db.collection("colleges").doc(session.collegeId)
        .collection("timetableIncharges").where("uid", "==", session.uid).get();
      const myDeptNames = Array.from(new Set(
        inchargeSnap.docs.map((d) => (d.data() as { departmentName?: string }).departmentName).filter((n): n is string => !!n)
      ));

      const [outgoingSnap, incomingSnap] = await Promise.all([
        coll.where("requestedBy", "==", session.uid).get(),
        myDeptNames.length > 0 ? coll.where("targetDepartmentName", "in", myDeptNames.slice(0, 30)).get() : Promise.resolve(null),
      ]);
      const incomingIds = new Set((incomingSnap?.docs ?? []).map((d) => d.id));
      const seen = new Set<string>();
      const requests: { id: string; [key: string]: unknown }[] = [];
      for (const d of outgoingSnap.docs) { seen.add(d.id); requests.push({ id: d.id, ...d.data(), incomingForMe: incomingIds.has(d.id) }); }
      if (incomingSnap) {
        for (const d of incomingSnap.docs) {
          if (seen.has(d.id)) continue;
          seen.add(d.id);
          requests.push({ id: d.id, ...d.data(), incomingForMe: true });
        }
      }
      // Timetable editor only: allocated lends onto the section this Incharge
      // is delegated, even when someone else raised them (same as the HOD path).
      const incharSectionId = new URL(request.url).searchParams.get("sectionId");
      if (incharSectionId) {
        const sec = (await db.collection("colleges").doc(session.collegeId).collection("sections").doc(incharSectionId).get())
          .data() as { courseId?: string; year?: number } | undefined;
        if (sec?.courseId && sec.year != null && await isTimetableIncharge(db, session.collegeId, session.uid, sec.courseId, sec.year)) {
          const allocatedSnap = await coll.where("sectionId", "==", incharSectionId).where("status", "==", "ALLOCATED").get();
          for (const d of allocatedSnap.docs) {
            if (seen.has(d.id)) continue;
            seen.add(d.id);
            requests.push({ id: d.id, ...d.data() });
          }
        }
      }
      requests.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return tb - ta;
      });
      return NextResponse.json({ requests });
    }

    if (session.role !== "HOD") {
      // Oversight roles see everything for the college.
      const snap = await coll.orderBy("createdAt", "desc").get();
      return NextResponse.json({ requests: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
    }

    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    // Own department + literal sub-departments only - NOT managed/grouped
    // branches. A request names a specific target department; only that
    // department (or its real parent, if it's a sub-department with no HOD
    // of its own) should see it, not whoever else happens to administer it
    // via a managedDepartments grouping (see ownDepartmentNames doc).
    // Only the department picked in "Working as" (and its sub-departments): IT's
    // page shows IT's requests, CSBS's page shows CSBS's - an HOD of both never
    // sees one department's requests mixed into the other's.
    const myNames = facultyManageableDepartmentNames(scope);
    const [outgoingSnap, incomingSnap] = await Promise.all([
      coll.where("requestedBy", "==", session.uid).get(),
      myNames.length > 0 ? coll.where("targetDepartmentName", "in", myNames.slice(0, 30)).get() : Promise.resolve(null),
    ]);

    // Addressed to one of this HOD's departments - includes a request they raised
    // themselves to another department they also head (it is still theirs to fulfil).
    const incomingIds = new Set((incomingSnap?.docs ?? []).map((d) => d.id));
    const seen = new Set<string>();
    const requests: { id: string; [key: string]: unknown }[] = [];
    for (const d of outgoingSnap.docs) {
      // A request this HOD raised from another of their departments belongs to that
      // department's page - unless it was addressed to this one.
      const from = (d.data() as { requestingDepartment?: string }).requestingDepartment;
      if (from && !canHodEditDepartment(scope, from) && !incomingIds.has(d.id)) continue;
      seen.add(d.id);
      requests.push({ id: d.id, ...d.data(), incomingForMe: incomingIds.has(d.id) });
    }
    if (incomingSnap) {
      for (const d of incomingSnap.docs) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        requests.push({ id: d.id, ...d.data(), incomingForMe: true });
      }
    }
    // Timetable editor only: every allocated lend onto this section, not just
    // the ones this person raised. Placing a lent-in subject is the section's
    // HOD / Sub-HOD's job, and the request may have been raised by someone
    // else in that department - without it the subject never reaches their
    // "Add a subject" picker. Gated by the same rule as the draft route
    // (canHodEditDepartment on the section's department).
    const sectionId = new URL(request.url).searchParams.get("sectionId");
    if (sectionId) {
      const sectionSnap = await db.collection("colleges").doc(session.collegeId).collection("sections").doc(sectionId).get();
      const sectionDepartment = (sectionSnap.data() as { department?: string } | undefined)?.department;
      if (sectionDepartment && canHodEditDepartment(scope, sectionDepartment)) {
        const allocatedSnap = await coll.where("sectionId", "==", sectionId).where("status", "==", "ALLOCATED").get();
        for (const d of allocatedSnap.docs) {
          if (seen.has(d.id)) continue;
          seen.add(d.id);
          requests.push({ id: d.id, ...d.data() });
        }
      }
    }
    requests.sort((a, b) => {
      const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
      return tb - ta;
    });

    return NextResponse.json({ requests });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-assignment-requests GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER", "COLLEGE_STAFF");
    const body = (await readJsonBody(request)) as {
      courseId?: string;
      sectionId?: string;
      subjectId?: string;
      targetDepartmentId?: string;
      // The same subject may be asked of several departments at once: one request goes to each.
      targetDepartmentIds?: string[];
      // Replace Faculty request: another department's faculty takes over this existing assignment.
      replaceAssignmentId?: string;
      proposedFacultyId?: string;
      reason?: string;
      // The semester being staffed. The same subject in another semester of the department has its own faculty and
      // its own requests, so neither the faculty cap nor "already asked" looks past this semester.
      timetableSemester?: number | null;
    };
    if (body.replaceAssignmentId) return await createReplaceRequest(session, body);
    const { courseId, sectionId, subjectId } = body;
    const semester = Number.isInteger(body.timetableSemester) && Number(body.timetableSemester) > 0 ? Number(body.timetableSemester) : null;
    const targetDepartmentIds = Array.from(new Set(
      [...(body.targetDepartmentIds ?? []), ...(body.targetDepartmentId ? [body.targetDepartmentId] : [])].filter(Boolean),
    ));
    if (!courseId || !sectionId || !subjectId || targetDepartmentIds.length === 0) {
      return NextResponse.json({ error: "courseId, sectionId, subjectId and at least one target department are required" }, { status: 400 });
    }
    if (targetDepartmentIds.length > 20) {
      return NextResponse.json({ error: "At most 20 departments at a time" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const [courseSnap, sectionSnap, subjectSnap, targetDeptSnaps, allDeptsSnap] = await Promise.all([
      collegeRef.collection("courses").doc(courseId).get(),
      collegeRef.collection("sections").doc(sectionId).get(),
      collegeRef.collection("subjects").doc(subjectId).get(),
      db.getAll(...targetDepartmentIds.map((id) => collegeRef.collection("departments").doc(id))),
      session.role === "HOD" ? collegeRef.collection("departments").get() : Promise.resolve(null),
    ]);
    if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    if (!subjectSnap.exists) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });
    if (targetDeptSnaps.some((d) => !d.exists)) return NextResponse.json({ error: "Target department not found" }, { status: 404 });

    const course = courseSnap.data() as { name: string; catalogId?: string };
    const section = sectionSnap.data() as { name: string; year: number; department: string };
    const subject = subjectSnap.data() as { name: string; code: string; hoursPerWeek: number };

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const allDepartments = (allDeptsSnap?.docs ?? []).map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
      if (!canHodEditDepartmentYear(scope, allDepartments, section.department, section.year, course.catalogId)) {
        return NextResponse.json({ error: "Section is not in your department, one of your sub-departments, or a year your department manages" }, { status: 403 });
      }
    } else {
      const ok = await isTimetableIncharge(db, session.collegeId, session.uid, courseId, section.year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }
    const semCheck = await resolveRequestedSemester(db, session.collegeId, courseId, section.year, semester, undefined, { forWrite: true });
    if (!semCheck.ok) {
      return NextResponse.json({ error: semCheck.error }, { status: 409 });
    }
    // A subject that already has faculty can still be asked of other departments (to add more),
    // up to the most faculty one subject can have in a section.
    const existingSnap = await collegeRef.collection("teachingAssignments")
      .where("sectionId", "==", sectionId).where("subjectId", "==", subjectId).get();
    // Counted per semester (an assignment with no semester recorded counts for every one, as everywhere else).
    const assignedCount = existingSnap.docs.filter((d) => {
      const a = d.data() as { isPast?: boolean; timetableSemester?: number | null };
      return !a.isPast && matchesCurrentSemester(a.timetableSemester, semester);
    }).length;
    if (assignedCount >= MAX_FACULTY_PER_SUBJECT) {
      return NextResponse.json({ error: `This subject already has ${MAX_FACULTY_PER_SUBJECT} faculty for this section - the most allowed` }, { status: 409 });
    }

    // One request per department; a department that already has an open request for this subject
    // and section is skipped (no duplicates to the same department), the rest still go.
    const openSnap = await collegeRef.collection("facultyAssignmentRequests")
      .where("sectionId", "==", sectionId)
      .where("subjectId", "==", subjectId)
      .where("status", "==", "PENDING")
      .get();
    const alreadyAsked = new Set(openSnap.docs
      .map((d) => d.data() as { targetDepartmentId?: string; replaceAssignmentId?: string; timetableSemester?: number | null })
      .filter((r) => !r.replaceAssignmentId) // a pending Replace Faculty request is a different ask
      .filter((r) => matchesCurrentSemester(r.timetableSemester, semester)) // another semester's request is a different ask
      .map((r) => r.targetDepartmentId));

    const requesterSnap = await collegeRef.collection("users").doc(session.uid).get();
    const requesterName = (requesterSnap.data() as { name?: string } | undefined)?.name ?? "HOD";

    const now = new Date();
    const created: { id: string; departmentName: string }[] = [];
    const skipped: { departmentName: string; reason: string }[] = [];
    for (const targetDeptSnap of targetDeptSnaps) {
      const targetDepartmentId = targetDeptSnap.id;
      const targetDept = targetDeptSnap.data() as { name: string; hodUid?: string };
      if (alreadyAsked.has(targetDepartmentId)) {
        skipped.push({ departmentName: targetDept.name, reason: "A request for this subject and section is already pending with them" });
        continue;
      }
      const ref = collegeRef.collection("facultyAssignmentRequests").doc();
      await ref.set({
        collegeId: session.collegeId,
        courseId,
        courseName: course.name,
        year: section.year,
        sectionId,
        sectionName: section.name,
        requestingDepartment: section.department,
        subjectId,
        subjectName: subject.name,
        subjectCode: subject.code,
        hoursPerWeek: subject.hoursPerWeek,
        ...(semester != null ? { timetableSemester: semester } : {}),
        targetDepartmentId,
        targetDepartmentName: targetDept.name,
        requestedBy: session.uid,
        requestedByName: requesterName,
        status: "PENDING",
        createdAt: now,
        updatedAt: now,
      });

      await collegeRef.collection("auditLogs").add({
        collegeId: session.collegeId,
        action: "FACULTY_ASSIGNMENT_REQUESTED",
        performedBy: session.uid,
        performedByName: requesterName,
        targetId: ref.id,
        details: { subjectName: subject.name, sectionName: section.name, targetDepartment: targetDept.name },
        timestamp: now,
      });

      if (targetDept.hodUid) {
        await notify(
          db,
          session.collegeId,
          targetDept.hodUid,
          "FACULTY_ASSIGNMENT_REQUESTED",
          "Faculty allocation requested",
          `${requesterName} asked ${targetDept.name} to allocate a faculty member for ${subject.name} (${course.name}, Section ${section.name})`,
          "/hod/assignment-requests"
        );
      }
      created.push({ id: ref.id, departmentName: targetDept.name });
    }

    if (created.length === 0) {
      return NextResponse.json({ error: skipped[0]?.reason ?? "Nothing to send", skipped }, { status: 409 });
    }
    return NextResponse.json({ id: created[0].id, created, skipped }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-assignment-requests POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// The requesting side takes back a request it sent (same people who may send
// one: the section's HOD, or the Timetable Incharge for its course-year).
// Only a request still waiting (PENDING) or already declined can go - an
// allocated one has a real assignment behind it, which is removed from the
// assignment itself.
export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER", "COLLEGE_STAFF");
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "The record to update is missing. Reload the page and try again." }, { status: 400 });

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("facultyAssignmentRequests").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Request not found. It may have been withdrawn or deleted." }, { status: 404 });
    const req = snap.data() as { status?: string; courseId?: string; year?: number; sectionId?: string; requestingDepartment?: string; requestedBy?: string };
    if (req.status === "ALLOCATED") {
      return NextResponse.json({ error: "This request is already allocated - remove the teaching assignment instead" }, { status: 409 });
    }

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (req.requestedBy !== session.uid) {
        const [deptsSnap, courseSnap] = await Promise.all([
          collegeRef.collection("departments").get(),
          req.courseId ? collegeRef.collection("courses").doc(req.courseId).get() : Promise.resolve(null),
        ]);
        const allDepartments = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as (DepartmentYearRow & Pick<Department, "name">)[];
        const catalogId = (courseSnap?.data() as { catalogId?: string } | undefined)?.catalogId;
        const allowed = req.year != null
          ? canHodEditDepartmentYear(scope, allDepartments, req.requestingDepartment ?? "", req.year, catalogId)
          : canHodEditDepartment(scope, req.requestingDepartment ?? "");
        if (!allowed) {
          return NextResponse.json({ error: "This request is not from your department or one of your sub-departments" }, { status: 403 });
        }
      }
    } else {
      const ok = req.courseId && req.year != null
        && await isTimetableIncharge(db, session.collegeId, session.uid, req.courseId, req.year);
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-assignment-requests DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
