export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { cleanTerm } from "@/lib/openElectives/enrollmentRules";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { batchPlanErrors, batchWarnings, busyFaculty, busyMemberSections, type BusyRow } from "@/lib/openElectives/groupSlotRules";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { memberSectionsLabel } from "@/lib/openElectives/slotDisplay";
import type { FacultyMember, StudentRecord } from "@/types";

// Open Elective group slot: ONE period for the whole group (students of several sections together), split by hand
// into batches that each have one faculty. Stored once in openElectiveSlots - never copied into the sections.
// Every student attends together, so any busy member section (or busy faculty) refuses the whole placement.
// Not atomic with the write: two placements made at the same instant could both pass the clash check.
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
const EXITED = new Set(["RESIGNED", "RETIRED"]);

const slotId = (groupId: string, academicYear: string, semester: number, day: string, period: number) =>
  `${groupId}__${academicYear}__s${semester}__${day}__P${period}`;

// ?groupId&semester -> this term's slots of the group.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const db = getAdminDb();
    const term = cleanTerm(await resolveCollegeAcademicYear(db, session.collegeId), url.searchParams.get("semester"));
    const groupId = url.searchParams.get("groupId") ?? "";
    if (!term.ok || !groupId) return NextResponse.json({ error: term.ok ? "Select an elective group." : term.error }, { status: 400 });
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to place elective periods." }, { status: 403 });
    const snap = await db.collection("colleges").doc(session.collegeId).collection("openElectiveSlots")
      .where("groupId", "==", groupId).where("academicYear", "==", term.academicYear).where("semester", "==", term.semester).get();
    return NextResponse.json({ slots: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (err) {
    return errorResponse(err, "[open-elective-slots GET]");
  }
}

// { groupId, semester, day, periodNumber, batches: [{ batch, facultyId }] }
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const term = cleanTerm(await resolveCollegeAcademicYear(db, session.collegeId), body.semester);
    if (!term.ok) return NextResponse.json({ error: term.error }, { status: 400 });
    const groupId = String(body.groupId ?? "");
    const day = String(body.day ?? "");
    const periodNumber = Number(body.periodNumber);
    if (!DAYS.includes(day)) return NextResponse.json({ error: "Select a day." }, { status: 400 });
    if (!Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 12) return NextResponse.json({ error: "Select a period." }, { status: 400 });
    const batches = (Array.isArray(body.batches) ? body.batches : []).map((b) => {
      const row = (b ?? {}) as Record<string, unknown>;
      return { batch: String(row.batch ?? "").trim(), facultyId: String(row.facultyId ?? "") };
    });
    const planErrors = batchPlanErrors(batches);
    if (planErrors.length > 0) return NextResponse.json({ error: planErrors[0], errors: planErrors }, { status: 400 });

    const group = await collegeRef.collection("openElectiveGroups").doc(groupId).get();
    if (!group.exists) return NextResponse.json({ error: "Open Elective group not found. It may have been deleted." }, { status: 404 });
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to place elective periods." }, { status: 403 });

    // The group's students this term, and their current records.
    const enrolled = await collegeRef.collection("openElectiveEnrollments")
      .where("groupId", "==", groupId).where("academicYear", "==", term.academicYear).where("semester", "==", term.semester).get();
    if (enrolled.empty) return NextResponse.json({ error: "No students are enrolled in this group for this semester." }, { status: 400 });
    const studentSnaps = await Promise.all(enrolled.docs.map((d) => collegeRef.collection("students").doc(String(d.get("studentId"))).get()));
    const students: StudentRecord[] = [];
    for (const s of studentSnaps) if (s.exists) students.push({ ...(s.data() as StudentRecord), id: s.id });
    for (const s of students) {
      if (!(await auth.canEnroll(s))) {
        return NextResponse.json({ error: "This group has students outside your department. Ask their HOD or Timetable Incharge to place it." }, { status: 403 });
      }
    }

    // Batch sizes (warnings only - students are never moved).
    const planned = new Set(batches.map((b) => b.batch));
    const counts: Record<string, number> = Object.fromEntries(batches.map((b) => [b.batch, 0]));
    let unbatched = 0;
    const subjectsOfBatch = new Map<string, Set<string>>();
    for (const d of enrolled.docs) {
      const label = String(d.get("electiveBatch") ?? "");
      if (!planned.has(label)) { unbatched += 1; continue; }
      counts[label] += 1;
      if (!subjectsOfBatch.has(label)) subjectsOfBatch.set(label, new Set());
      subjectsOfBatch.get(label)!.add(String(d.get("subjectId")));
    }
    // A batch is taught as one subject: it must hold students, all of the same subject (use a separate name per subject).
    const emptyBatch = batches.find((b) => counts[b.batch] === 0);
    if (emptyBatch) return NextResponse.json({ error: `Batch ${emptyBatch.batch} has no students.` }, { status: 400 });
    const mixedBatch = batches.find((b) => (subjectsOfBatch.get(b.batch)?.size ?? 0) > 1);
    if (mixedBatch) {
      return NextResponse.json({ error: `Batch ${mixedBatch.batch} has students of more than one subject. Use a separate batch name for each subject.` }, { status: 409 });
    }
    const warnings = batchWarnings(counts, unbatched);
    const batchSubjectId = new Map(batches.map((b) => [b.batch, [...(subjectsOfBatch.get(b.batch) ?? [])][0] ?? ""]));
    const subjectDocs = await Promise.all([...new Set(batchSubjectId.values())].map((sid) => collegeRef.collection("subjects").doc(sid).get()));
    const subjectInfo = new Map(subjectDocs.map((s) => [s.id, { name: String(s.get("name") ?? ""), code: String(s.get("code") ?? ""), shortCode: String(s.get("shortCode") ?? "") }]));

    // Member sections = the sections the enrolled students sit in now.
    const memberSectionIds = new Set<string>();
    // Kept on the slot so the faculty views can label it ("IT B + C") and pick the period timings without more reads.
    const memberSections = new Map<string, { id: string; department: string; name: string; courseId: string; courseName: string; year: number }>();
    const unresolved = new Set<string>();
    const lookups = new Map<string, Promise<FirebaseFirestore.QuerySnapshot>>();
    for (const s of students) {
      if (!s.section) continue;
      const key = `${s.courseId}|${s.year}|${s.section}`;
      if (!lookups.has(key)) {
        lookups.set(key, collegeRef.collection("sections").where("courseId", "==", s.courseId).where("year", "==", s.year).where("name", "==", s.section).get());
      }
      const snap = await lookups.get(key)!;
      const hit = snap.docs.find((d) => [s.department, s.secondaryDepartment].includes(d.get("department"))) ?? snap.docs[0];
      if (hit) {
        memberSectionIds.add(hit.id);
        memberSections.set(hit.id, { id: hit.id, department: String(hit.get("department") ?? ""), name: String(hit.get("name") ?? ""), courseId: String(hit.get("courseId") ?? ""), courseName: String(hit.get("courseName") ?? ""), year: Number(hit.get("year") ?? 0) });
      } else unresolved.add(`${s.section} (year ${s.year})`);
    }
    if (unresolved.size > 0) {
      return NextResponse.json({ error: `Unable to find the section for: ${[...unresolved].join(", ")}. Check those students' sections.` }, { status: 409 });
    }

    // Faculty: must exist, still be in service, and not be Office-Only.
    const facultyIds = batches.map((b) => b.facultyId);
    const facultySnaps = await Promise.all(facultyIds.map((id) => collegeRef.collection("facultyMembers").doc(id).get()));
    const facultyNames = new Map<string, string>();
    const facultyDepartments = new Map<string, string>();
    for (const f of facultySnaps) {
      if (!f.exists) return NextResponse.json({ error: "Faculty not found. They may have been removed." }, { status: 404 });
      const data = { ...(f.data() as FacultyMember), id: f.id };
      if (EXITED.has(String((data as { status?: string }).status ?? ""))) return NextResponse.json({ error: `${facultyDisplayName(data)} has left the college.` }, { status: 409 });
      if ((data as { officeOnly?: unknown }).officeOnly) return NextResponse.json({ error: `${facultyDisplayName(data)} is Office-Only Faculty and cannot be given classes.` }, { status: 409 });
      facultyNames.set(f.id, facultyDisplayName(data));
      facultyDepartments.set(f.id, String((data as { department?: string }).department ?? ""));
    }

    // Clash check: the member sections' timetable and the faculty's own timetable at this day + period.
    const rowsOf = (docs: FirebaseFirestore.QueryDocumentSnapshot[]): BusyRow[] => docs
      .map((d) => d.data() as { sectionId: string; facultyId?: string; day: string; periodNumber: number; semester?: number | null; academicYear?: string })
      .filter((x) => matchesCurrentSemester(x.semester, term.semester) && (!x.academicYear || x.academicYear === term.academicYear))
      .map((x) => ({ sectionId: x.sectionId, facultyId: x.facultyId, day: x.day, periodNumber: x.periodNumber }));
    const slots = collegeRef.collection("timetableSlots");
    const [sectionSnaps, facultySlotSnaps, otherGroups] = await Promise.all([
      Promise.all([...memberSectionIds].map((id) => slots.where("sectionId", "==", id).get())),
      Promise.all(facultyIds.map((id) => slots.where("facultyId", "==", id).get())),
      collegeRef.collection("openElectiveSlots").where("academicYear", "==", term.academicYear)
        .where("semester", "==", term.semester).where("day", "==", day).where("periodNumber", "==", periodNumber).get(),
    ]);
    const busy = [...sectionSnaps, ...facultySlotSnaps].flatMap((s) => rowsOf(s.docs));
    // Another elective group already placed at this exact period counts as busy for its sections and faculty.
    for (const g of otherGroups.docs) {
      const other = g.data() as { memberSectionIds?: string[]; batches?: { facultyId: string }[] };
      for (const sectionId of other.memberSectionIds ?? []) busy.push({ sectionId, day, periodNumber });
      for (const b of other.batches ?? []) busy.push({ sectionId: "", facultyId: b.facultyId, day, periodNumber });
    }
    const busySections = busyMemberSections([...memberSectionIds], busy, day, periodNumber);
    if (busySections.length > 0) {
      const names = await Promise.all(busySections.map(async (id) => {
        const s = await collegeRef.collection("sections").doc(id).get();
        return s.exists ? `${s.get("department")} ${s.get("name")} (year ${s.get("year")})` : id;
      }));
      return NextResponse.json({ error: `${names.join(", ")} already ${names.length === 1 ? "has" : "have"} a class at that period. Choose another period.`, code: "SECTION_BUSY", sections: names }, { status: 409 });
    }
    const busyTeachers = busyFaculty(facultyIds, busy, day, periodNumber);
    if (busyTeachers.length > 0) {
      const names = busyTeachers.map((id) => facultyNames.get(id) ?? id);
      return NextResponse.json({ error: `${names.join(", ")} already ${names.length === 1 ? "has" : "have"} a class at that period.`, code: "FACULTY_BUSY" }, { status: 409 });
    }

    const id = slotId(groupId, term.academicYear, term.semester, day, periodNumber);
    try {
      // The slot and each faculty's load record are written together, or not at all.
      const writer = db.batch();
      writer.create(collegeRef.collection("openElectiveSlots").doc(id), {
        groupId, groupName: String(group.get("name") ?? ""), academicYear: term.academicYear, semester: term.semester,
        day, periodNumber, memberSectionIds: [...memberSectionIds], memberSections: [...memberSections.values()],
        batches: batches.map((b) => {
          const subjectId = batchSubjectId.get(b.batch) ?? "";
          return {
            batch: b.batch, facultyId: b.facultyId, facultyName: facultyNames.get(b.facultyId) ?? "", studentCount: counts[b.batch],
            subjectId, subjectName: subjectInfo.get(subjectId)?.name ?? "", subjectCode: subjectInfo.get(subjectId)?.shortCode || subjectInfo.get(subjectId)?.code || "",
          };
        }),
        createdByUid: session.uid, createdByName: session.email, createdAt: new Date().toISOString(),
      });
      // Teaching load: ONE record per faculty for this period (1 hour a week), in the semester-scoped shape every load
      // table, resume and load picker already reads - not one per section. Removed with the period.
      const first = [...memberSections.values()][0];
      const label = memberSectionsLabel([...memberSections.values()]);
      const now = new Date();
      for (const b of batches) {
        const info = subjectInfo.get(batchSubjectId.get(b.batch) ?? "");
        writer.set(collegeRef.collection("teachingAssignments").doc(`elective_${id}_${b.facultyId}`), {
          collegeId: session.collegeId, facultyId: b.facultyId, facultyName: facultyNames.get(b.facultyId) ?? "",
          subjectId: batchSubjectId.get(b.batch) ?? "", subjectName: info?.name ?? "", subjectCode: info?.code ?? "",
          ...(info?.shortCode ? { shortCode: info.shortCode } : {}),
          department: facultyDepartments.get(b.facultyId) ?? "",
          academicYear: term.academicYear, semester: term.semester, section: label, hoursPerWeek: 1,
          ...(first?.courseName ? { courseName: first.courseName } : {}), ...(first ? { year: first.year } : {}),
          electiveSlotId: id, electiveGroupId: groupId, electiveBatch: b.batch,
          assignedBy: session.uid, assignedByName: session.role, createdAt: now, updatedAt: now,
        });
      }
      await writer.commit();
    } catch (err) {
      if ((err as { code?: number }).code === 6) return NextResponse.json({ error: "This group already has a period at that day and period." }, { status: 409 });
      throw err;
    }
    return NextResponse.json({ id, memberSectionIds: [...memberSectionIds], warnings }, { status: 201 });
  } catch (err) {
    return errorResponse(err, "[open-elective-slots POST]");
  }
}

// ?id= - removes a group slot; only the HOD or the person who placed it.
export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) return NextResponse.json({ error: "Select an elective period." }, { status: 400 });
    const db = getAdminDb();
    const auth = await enrollAuthority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to remove elective periods." }, { status: 403 });
    const ref = db.collection("colleges").doc(session.collegeId).collection("openElectiveSlots").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Elective period not found. It may have been deleted." }, { status: 404 });
    if (session.role !== "HOD" && snap.get("createdByUid") !== session.uid) {
      return NextResponse.json({ error: "Only the HOD or the person who placed this period can remove it." }, { status: 403 });
    }
    // The period and each faculty's load record for it go together.
    const cleanup = db.batch();
    cleanup.delete(ref);
    const assignments = db.collection("colleges").doc(session.collegeId).collection("teachingAssignments");
    for (const b of (snap.get("batches") ?? []) as { facultyId: string }[]) cleanup.delete(assignments.doc(`elective_${id}_${b.facultyId}`));
    await cleanup.commit();
    return NextResponse.json({ removed: true });
  } catch (err) {
    return errorResponse(err, "[open-elective-slots DELETE]");
  }
}

function errorResponse(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
