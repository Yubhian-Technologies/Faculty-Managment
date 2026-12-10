export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { loadHodStudentScope } from "@/lib/mentoring/access";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { cleanTerm, enrollmentId, inchargeCovers, studentBlock } from "@/lib/openElectives/enrollmentRules";
import { compareStudentsForList } from "@/lib/students/listOrder";
import type { StudentRecord } from "@/types";

const SECTION_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// Open Elective enrollment. The HOD (own departments, the same scope as mentoring) or a Timetable
// Incharge (their department + year) picks which students take which subject of a group. Every student
// is judged on their own, so one HOD can never change another department's students.
// Phase 4 adds: refuse moving a student off a subject once attendance exists for it.
const MAX_STUDENTS_PER_CALL = 300;
const MAX_CANDIDATES = 3000;

type Cell = { departmentName: string; year: number };

async function inchargeCells(db: Firestore, collegeId: string, uid: string): Promise<Cell[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("timetableIncharges").where("uid", "==", uid).get();
  return snap.docs.map((d) => d.data() as Cell);
}

/** What this caller may enroll: a per-student check, plus the departments to list candidates from. */
async function authority(db: Firestore, collegeId: string, uid: string, role: string) {
  const cells = await inchargeCells(db, collegeId, uid);
  const hod = role === "HOD" ? await loadHodStudentScope(db, collegeId, uid) : null;
  const canEnroll = async (s: StudentRecord) =>
    inchargeCovers(cells, s) || (hod ? await hod.canAssign(s) : false);
  const departments = [...new Set([...cells.map((c) => c.departmentName), ...(hod?.scope.ownDepartmentNames ?? [])])];
  return { canEnroll, departments, any: departments.length > 0 };
}

const col = (db: Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);

// ?groupId&academicYear&semester[&year] -> this term's enrollments of the group, and the students the caller may enroll.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const db = getAdminDb();
    // The college's own current academic year - the one attendance uses - never a typed value.
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const term = cleanTerm(academicYear, url.searchParams.get("semester"));
    const groupId = url.searchParams.get("groupId") ?? "";
    if (!term.ok || !groupId) return NextResponse.json({ error: term.ok ? "Select an elective group." : term.error }, { status: 400 });
    const auth = await authority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to enroll students." }, { status: 403 });

    const year = Number(url.searchParams.get("year")) || null;
    if (!year) return NextResponse.json({ error: "Select a year." }, { status: 400 });
    const [enrolled, ...studentSnaps] = await Promise.all([
      col(db, session.collegeId, "openElectiveEnrollments")
        .where("groupId", "==", groupId).where("academicYear", "==", term.academicYear)
        .where("semester", "==", term.semester).where("year", "==", year).get(),
      ...Array.from({ length: Math.ceil(auth.departments.length / 30) }, (_, i) => {
        return col(db, session.collegeId, "students").where("department", "in", auth.departments.slice(i * 30, i * 30 + 30))
          .where("status", "==", "REGULAR").where("year", "==", year).limit(MAX_CANDIDATES).get();
      }),
    ]);
    const students: { id: string; name: string; rollNumber: string; department: string; section: string; year: number }[] = [];
    for (const snap of studentSnaps) {
      for (const d of snap.docs) {
        const s = { ...(d.data() as StudentRecord), id: d.id };
        if (await auth.canEnroll(s)) students.push({ id: s.id, name: s.name, rollNumber: s.rollNumber ?? "", department: s.department, section: s.section, year: s.year });
      }
    }
    // Section by section (CSE-A, CSE-B, ...; no section last), then the Students lists' order inside
    // each: Regd. No, then name for students without one.
    students.sort((a, b) => {
      const sa = (a.section ?? "").trim(), sb = (b.section ?? "").trim();
      if (sa && !sb) return -1;
      if (!sa && sb) return 1;
      return SECTION_ORDER.compare(sa, sb) || compareStudentsForList(a, b);
    });
    // Only enrolments of the caller's own departments - the group is college-wide, other departments' names stay hidden.
    const visible = new Set(auth.departments);
    const enrollments = enrolled.docs.map((d) => d.data()).filter((e) => visible.has(String(e.department ?? "")));
    return NextResponse.json({ academicYear, enrollments, students });
  } catch (err) {
    return errorResponse(err, "[open-elective-enrollments GET]");
  }
}

// { groupId, subjectId | null, academicYear, semester, studentIds } - subjectId null removes the students' pick.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const term = cleanTerm(await resolveCollegeAcademicYear(db, session.collegeId), body.semester);
    if (!term.ok) return NextResponse.json({ error: term.error }, { status: 400 });
    const groupId = String(body.groupId ?? "");
    const subjectId = typeof body.subjectId === "string" && body.subjectId ? body.subjectId : null;
    const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String).filter(Boolean))] : [];
    if (studentIds.length === 0) return NextResponse.json({ error: "Select at least one student." }, { status: 400 });
    if (studentIds.length > MAX_STUDENTS_PER_CALL) return NextResponse.json({ error: `Select at most ${MAX_STUDENTS_PER_CALL} students at a time.` }, { status: 400 });

    const group = await col(db, session.collegeId, "openElectiveGroups").doc(groupId).get();
    if (!group.exists) return NextResponse.json({ error: "Open Elective group not found. It may have been deleted." }, { status: 404 });
    if (subjectId && !((group.data()?.subjectIds ?? []) as string[]).includes(subjectId)) {
      return NextResponse.json({ error: "That subject is not in this Open Elective group." }, { status: 400 });
    }
    const auth = await authority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to enroll students." }, { status: 403 });

    const snaps = await Promise.all(studentIds.map((id) => col(db, session.collegeId, "students").doc(id).get()));
    const writer = new ChunkedBatch(db);
    const done: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    const now = new Date().toISOString();
    for (const snap of snaps) {
      if (!snap.exists) { skipped.push({ id: snap.id, reason: "Student not found" }); continue; }
      const s = { ...(snap.data() as StudentRecord), id: snap.id };
      if (!(await auth.canEnroll(s))) { skipped.push({ id: s.id, reason: "Outside your department" }); continue; }
      const ref = col(db, session.collegeId, "openElectiveEnrollments").doc(enrollmentId(groupId, term.academicYear, term.semester, s.id));
      if (!subjectId) { writer.delete(ref); done.push(s.id); continue; }
      const block = studentBlock(s.status);
      if (block) { skipped.push({ id: s.id, reason: block }); continue; }
      writer.set(ref, {
        groupId, subjectId, studentId: s.id, studentName: s.name, rollNumber: s.rollNumber ?? "",
        department: s.department, section: s.section, year: s.year,
        academicYear: term.academicYear, semester: term.semester, enrolledAt: now, byUid: session.uid, byName: session.email,
      });
      done.push(s.id);
    }
    await writer.commit();
    return NextResponse.json({ enrolled: done.length, skipped });
  } catch (err) {
    return errorResponse(err, "[open-elective-enrollments POST]");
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
