export const dynamic = "force-dynamic";

import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { isNonTeachingFaculty, noAcademicWorkMessage } from "@/lib/faculty/facultyGroup";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import {
  ASSIGNMENT_HAS_HISTORY_MESSAGE,
  AssignmentHasHistoryError,
  deleteAssignmentWithSlots,
  findAssignmentHistory,
} from "@/lib/teaching/deleteAssignment";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { resolveRequestedSemester } from "@/lib/college/semester";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { cleanTerm } from "@/lib/openElectives/enrollmentRules";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { groupOfSubject } from "@/lib/openElectives/rosterFilter";
import { batchAssignmentId, batchLoadId, batchRoster, electiveAssignments, electiveScope, inAcademicYear } from "@/lib/openElectives/batchRoster";
import { memberSectionsLabel } from "@/lib/openElectives/slotDisplay";
import type { FacultyMember } from "@/types";

// Teaching Assignments for an Open / Professional Elective. Students are enrolled and split into batches on the Electives
// tab; here the HOD / Timetable Incharge gives each BATCH its faculty. That creates a normal assignment in every section
// the batch's students sit in (so the timetable, attendance, marks and reports treat it like any subject), plus ONE
// teaching-load record for the faculty listing all those sections together.
const EXITED = new Set(["RESIGNED", "RETIRED", "INACTIVE"]);
const col = (db: FirebaseFirestore.Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);

/** The batch records of ONE subject of the group for one term. */
async function assignmentsOfSubject(
  db: FirebaseFirestore.Firestore, collegeId: string, groupId: string, subjectId: string, term: { academicYear: string; semester: number },
) {
  return (await electiveAssignments(db, collegeId, groupId))
    .filter((a) => a.subjectId === subjectId && a.semester === term.semester && inAcademicYear(a, term.academicYear));
}

// ?subjectId&semester -> whether the subject is an elective and its batches (students, sections, faculty so far).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const subjectId = url.searchParams.get("subjectId") ?? "";
    const db = getAdminDb();
    const groupId = (await groupOfSubject(db, session.collegeId)).get(subjectId);
    if (!groupId) return NextResponse.json({ isElective: false });
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const term = cleanTerm(academicYear, url.searchParams.get("semester"));
    if (!term.ok) return NextResponse.json({ error: term.error }, { status: 400 });
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to assign faculty to electives." }, { status: 403 });

    const enrolled = await col(db, session.collegeId, "openElectiveEnrollments")
      .where("groupId", "==", groupId).where("subjectId", "==", subjectId)
      .where("academicYear", "==", term.academicYear).where("semester", "==", term.semester).get();
    const visible = new Set(auth.departments);
    const counts = new Map<string, number>();
    let unbatched = 0;
    for (const d of enrolled.docs) {
      if (!visible.has(String(d.get("department") ?? ""))) continue;
      const label = String(d.get("electiveBatch") ?? "");
      if (!label) unbatched += 1; else counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const assigned = new Map<string, { facultyId: string; facultyName: string }>();
    for (const a of await assignmentsOfSubject(db, session.collegeId, groupId, subjectId, term)) {
      if (a.facultyId) assigned.set(a.batch, { facultyId: a.facultyId, facultyName: a.facultyName });
    }
    const batches = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([batch, students]) => ({ batch, students, faculty: assigned.get(batch) ?? null }));
    return NextResponse.json({ isElective: true, groupId, batches, unbatched });
  } catch (err) {
    return errorResponse(err, "[open-elective-batches GET]");
  }
}

// { subjectId, batch, facultyId, semester }
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const term = cleanTerm(academicYear, body.semester);
    if (!term.ok) return NextResponse.json({ error: term.error }, { status: 400 });
    const subjectId = String(body.subjectId ?? "");
    const batch = String(body.batch ?? "").trim();
    const facultyId = String(body.facultyId ?? "");
    if (!batch) return NextResponse.json({ error: "Select a batch." }, { status: 400 });
    if (!facultyId) return NextResponse.json({ error: "Select a faculty." }, { status: 400 });
    const groupId = (await groupOfSubject(db, session.collegeId)).get(subjectId);
    if (!groupId) return NextResponse.json({ error: "That subject is not in an Open Elective group." }, { status: 400 });
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to assign faculty to electives." }, { status: 403 });

    const [subjectSnap, facultySnap] = await Promise.all([
      col(db, session.collegeId, "subjects").doc(subjectId).get(),
      col(db, session.collegeId, "facultyMembers").doc(facultyId).get(),
    ]);
    if (!subjectSnap.exists) return NextResponse.json({ error: "Subject not found. It may have been deleted." }, { status: 404 });
    if (!facultySnap.exists) return NextResponse.json({ error: "Faculty not found. They may have been removed." }, { status: 404 });
    const faculty = { ...(facultySnap.data() as FacultyMember), id: facultySnap.id } as FacultyMember & { status?: string; officeOnly?: unknown };
    const facultyName = facultyDisplayName(faculty);
    if (EXITED.has(String(faculty.status ?? ""))) return NextResponse.json({ error: faculty.status === "INACTIVE" ? `${facultyName} is inactive.` : `${facultyName} has left the college.` }, { status: 409 });
    const groupsOn = await facultyGroupsOn(db, session.collegeId);
    if (isNonTeachingFaculty(faculty, groupsOn)) return NextResponse.json({ error: noAcademicWorkMessage(faculty, facultyName, groupsOn) }, { status: 409 });

    const roster = await batchRoster(db, session.collegeId, { groupId, subjectId, batch, academicYear: term.academicYear, semester: term.semester });
    if (roster.unresolved.length > 0) {
      return NextResponse.json({ error: `Unable to find the section for: ${roster.unresolved.join(", ")}. Check those students' sections.` }, { status: 409 });
    }
    if (roster.students.length === 0) return NextResponse.json({ error: `Batch ${batch} has no students.` }, { status: 400 });
    const seenCourseYear = new Set<string>();
    for (const sec of roster.sections) {
      const k = `${sec.courseId}_${sec.year}`;
      if (seenCourseYear.has(k)) continue;
      seenCourseYear.add(k);
      const semCheck = await resolveRequestedSemester(db, session.collegeId, sec.courseId, sec.year, term.semester, undefined, { forWrite: true });
      if (!semCheck.ok) return NextResponse.json({ error: semCheck.error }, { status: 409 });
    }
    for (const r of roster.students) {
      if (!(await auth.canEnroll(r.student))) {
        return NextResponse.json({ error: "This batch has students outside your department. Ask their HOD or Timetable Incharge to assign it." }, { status: 403 });
      }
    }

    // One faculty per batch: assigning another needs the first removed (their timetable slots go with it).
    const existing = (await assignmentsOfSubject(db, session.collegeId, groupId, subjectId, term)).filter((a) => a.batch === batch);
    if (existing.some((a) => a.facultyId && a.facultyId !== facultyId)) {
      return NextResponse.json({ error: `Batch ${batch} already has ${existing[0].facultyName || "a faculty"}. Remove that assignment first.` }, { status: 409 });
    }
    // Re-assigning the same faculty updates the records already there; new ones are named by subject and year.
    const scope = electiveScope(groupId, subjectId, term.academicYear);
    const idOf = (sectionId: string) => existing.find((a) => a.sectionId === sectionId)?.id ?? batchAssignmentId(scope, batch, term.semester, sectionId);
    const loadId = existing.find((a) => !a.sectionId)?.id ?? batchLoadId(scope, batch, term.semester);

    const subject = subjectSnap.data() as { name?: string; code?: string; shortCode?: string; hoursPerWeek?: number };
    const now = new Date();
    const writer = db.batch();
    for (const sec of roster.sections) {
      writer.set(col(db, session.collegeId, "teachingAssignments").doc(idOf(sec.id)), {
        collegeId: session.collegeId, facultyId, facultyName,
        courseId: sec.courseId, courseName: sec.courseName, year: sec.year, sectionId: sec.id, sectionName: sec.name,
        subjectId, subjectName: subject.name ?? "", subjectCode: subject.code ?? "", ...(subject.shortCode ? { shortCode: subject.shortCode } : {}),
        department: sec.department, hoursPerWeek: subject.hoursPerWeek ?? 0, timetableSemester: term.semester,
        // Counted once in the teaching load by the record below, and drawn once on the faculty's timetable.
        excludeFromResume: true,
        electiveGroupId: groupId, electiveBatch: batch, electiveYear: term.academicYear,
        assignedBy: session.uid, assignedByName: session.role, createdAt: now, updatedAt: now,
      }, { merge: true });
    }
    // The faculty's teaching load: ONE row for the batch, listing every section they deal with.
    const first = roster.sections[0];
    writer.set(col(db, session.collegeId, "teachingAssignments").doc(loadId), {
      collegeId: session.collegeId, facultyId, facultyName,
      subjectId, subjectName: subject.name ?? "", subjectCode: subject.code ?? "", ...(subject.shortCode ? { shortCode: subject.shortCode } : {}),
      department: String((faculty as { department?: string }).department ?? ""),
      academicYear: term.academicYear, semester: term.semester, section: memberSectionsLabel(roster.sections),
      hoursPerWeek: subject.hoursPerWeek ?? 0,
      ...(first?.courseName ? { courseName: first.courseName } : {}), ...(first ? { year: first.year } : {}),
      electiveGroupId: groupId, electiveBatch: batch,
      assignedBy: session.uid, assignedByName: session.role, createdAt: now, updatedAt: now,
    }, { merge: true });
    await writer.commit();

    await writeAuditLogSafe(db, session.collegeId, {
      action: "TEACHING_ASSIGNMENT_CREATED", performedBy: session.uid, performedByName: session.email || session.role, targetId: loadId,
      details: { facultyId, facultyName, subjectId, subjectName: subject.name ?? "", semester: term.semester, shape: "ELECTIVE_BATCH", batch, sections: roster.sections.length },
    });
    return NextResponse.json({ assigned: roster.sections.length, students: roster.students.length }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "[open-elective-batches POST]");
  }
}

// ?subjectId&batch&semester - removes the batch's faculty: every section's assignment and timetable slots, and the load row.
export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const subjectId = url.searchParams.get("subjectId") ?? "";
    const batch = url.searchParams.get("batch") ?? "";
    const db = getAdminDb();
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const term = cleanTerm(academicYear, url.searchParams.get("semester"));
    if (!term.ok) return NextResponse.json({ error: term.error }, { status: 400 });
    const groupId = (await groupOfSubject(db, session.collegeId)).get(subjectId);
    if (!groupId || !batch) return NextResponse.json({ error: "Select a batch." }, { status: 400 });
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to remove elective assignments." }, { status: 403 });

    const mine = (await assignmentsOfSubject(db, session.collegeId, groupId, subjectId, term)).filter((a) => a.batch === batch);
    if (mine.length === 0) return NextResponse.json({ error: "Assignment not found. It may have been deleted." }, { status: 404 });
    const seenCourseYear = new Set<string>();
    for (const a of mine) {
      if (!a.courseId || a.year == null) continue;
      const k = `${a.courseId}_${a.year}`;
      if (seenCourseYear.has(k)) continue;
      seenCourseYear.add(k);
      const semCheck = await resolveRequestedSemester(db, session.collegeId, a.courseId, a.year, term.semester, undefined, { forWrite: true });
      if (!semCheck.ok) return NextResponse.json({ error: semCheck.error }, { status: 409 });
    }
    const history = await findAssignmentHistory(db, session.collegeId, mine.map((a) => a.id));
    if (history.attendance || history.marks) {
      return NextResponse.json({ error: ASSIGNMENT_HAS_HISTORY_MESSAGE }, { status: 409 });
    }
    for (const a of mine) {
      if (a.sectionId) await deleteAssignmentWithSlots(db, session.collegeId, a.id, session.uid);
      else await col(db, session.collegeId, "teachingAssignments").doc(a.id).delete();
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "TEACHING_ASSIGNMENT_DELETED", performedBy: session.uid, performedByName: session.email || session.role, targetId: mine.find((a) => !a.sectionId)?.id ?? mine[0].id,
      details: { subjectId, semester: term.semester, shape: "ELECTIVE_BATCH", batch },
    });
    return NextResponse.json({ removed: mine.length });
  } catch (err) {
    return errorResponse(err, "[open-elective-batches DELETE]");
  }
}

function errorResponse(err: unknown, label: string) {
  if (err instanceof AssignmentHasHistoryError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
