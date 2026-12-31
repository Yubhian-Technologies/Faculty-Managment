export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { batchLockBlock, cleanTerm, enrollmentId, studentBlock } from "@/lib/openElectives/enrollmentRules";
import { lockedBatches, placeInSections } from "@/lib/openElectives/batchRoster";
import { ensureSectionInBatch } from "@/lib/openElectives/joinBatch";
import { enrollAuthority } from "@/lib/openElectives/enrollAuthority";
import { groupMatchesTerm, groupTermLabel, type GroupTerm } from "@/lib/openElectives/groupRules";
import { compareStudentsForList } from "@/lib/students/listOrder";
import type { StudentRecord } from "@/types";

const SECTION_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// Open Elective enrollment. The HOD (own departments, the same scope as mentoring) or a Timetable
// Incharge (their department + year) picks which students take which subject of a group. Every student
// is judged on their own, so one HOD can never change another department's students.
// Phase 4 adds: refuse moving a student off a subject once attendance exists for it.
const MAX_STUDENTS_PER_CALL = 300;
const MAX_CANDIDATES = 3000;

const authority = enrollAuthority;

const col = (db: Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);

// ?options=1 -> the years that really have students the caller may enroll (so a filter never offers an empty year).
// ?groupId&academicYear&semester[&year] -> this term's enrollments of the group, and the students the caller may
// still enroll (those who have not chosen a subject of the group yet - a student takes one subject per group).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const db = getAdminDb();
    if (url.searchParams.get("options") === "1") {
      const auth = await authority(db, session.collegeId, session.uid, session.role);
      if (!auth.any) return NextResponse.json({ error: "You do not have access to enroll students." }, { status: 403 });
      const snaps = await Promise.all(Array.from({ length: Math.ceil(auth.departments.length / 30) }, (_, i) =>
        col(db, session.collegeId, "students").where("department", "in", auth.departments.slice(i * 30, i * 30 + 30))
          .where("status", "==", "REGULAR").limit(MAX_CANDIDATES).get()));
      const years = new Set<number>();
      for (const snap of snaps) {
        for (const d of snap.docs) {
          const st = { ...(d.data() as StudentRecord), id: d.id };
          if (st.year && !years.has(st.year) && (await auth.canEnroll(st))) years.add(st.year);
        }
      }
      return NextResponse.json({ years: [...years].sort((a, b) => a - b) });
    }
    // The college's own current academic year - the one attendance uses - never a typed value.
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const term = cleanTerm(academicYear, url.searchParams.get("semester"));
    const groupId = url.searchParams.get("groupId") ?? "";
    if (!term.ok || !groupId) return NextResponse.json({ error: term.ok ? "Select an elective group." : term.error }, { status: 400 });
    const auth = await authority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to enroll students." }, { status: 403 });

    const year = Number(url.searchParams.get("year")) || null;
    if (!year) return NextResponse.json({ error: "Select a year." }, { status: 400 });
    const groupSnap = await col(db, session.collegeId, "openElectiveGroups").doc(groupId).get();
    if (!groupSnap.exists) return NextResponse.json({ error: "Open Elective group not found. It may have been deleted." }, { status: 404 });
    if (!groupMatchesTerm(groupSnap.data() as GroupTerm, year, term.semester)) {
      return NextResponse.json({ error: `This elective group is for ${groupTermLabel(groupSnap.data() as GroupTerm)}.` }, { status: 400 });
    }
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
    const alreadyChosen = new Set(enrolled.docs.map((d) => String(d.data().studentId ?? "")));
    for (const snap of studentSnaps) {
      for (const d of snap.docs) {
        const s = { ...(d.data() as StudentRecord), id: d.id };
        if (alreadyChosen.has(s.id)) continue;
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
    // An enrolment keeps the section the student had when they enrolled; show the section they are in now (the student
    // records were just read above, so this costs nothing extra).
    const now = new Map<string, { section: string; department: string }>();
    for (const snap of studentSnaps) for (const d of snap.docs) { const st = d.data() as StudentRecord; now.set(d.id, { section: st.section ?? "", department: st.department }); }
    const enrollments = enrolled.docs.map((d) => d.data())
      .map((e) => { const cur = now.get(String(e.studentId ?? "")); return cur ? { ...e, section: cur.section, department: cur.department } : e; })
      .filter((e) => visible.has(String(e.department ?? "")));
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
    // { setBatch: true, electiveBatch } only labels students already enrolled in the group (blank clears it).
    const setBatch = body.setBatch === true;
    // { move: true, subjectId } moves students already enrolled in this group to another of its subjects.
    const move = body.move === true;
    const electiveBatch = typeof body.electiveBatch === "string" ? body.electiveBatch.trim().slice(0, 20) : "";
    const studentIds = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.map(String).filter(Boolean))] : [];
    if (studentIds.length === 0) return NextResponse.json({ error: "Select at least one student." }, { status: 400 });
    if (studentIds.length > MAX_STUDENTS_PER_CALL) return NextResponse.json({ error: `Select at most ${MAX_STUDENTS_PER_CALL} students at a time.` }, { status: 400 });

    const group = await col(db, session.collegeId, "openElectiveGroups").doc(groupId).get();
    if (!group.exists) return NextResponse.json({ error: "Open Elective group not found. It may have been deleted." }, { status: 404 });
    if (subjectId && !((group.data()?.subjectIds ?? []) as string[]).includes(subjectId)) {
      return NextResponse.json({ error: "That subject is not in this Open Elective group." }, { status: 400 });
    }
    const groupTerm = group.data() as GroupTerm;
    // A group of Year 2 Semester 3 takes only that semester's enrolments, and only Year 2 students.
    if (groupTerm.semester && groupTerm.semester !== term.semester) {
      return NextResponse.json({ error: `This elective group is for ${groupTermLabel(groupTerm)}.` }, { status: 400 });
    }
    const auth = await authority(db, session.collegeId, session.uid, session.role);
    if (!auth.any) return NextResponse.json({ error: "You do not have access to enroll students." }, { status: 403 });

    const snaps = await Promise.all(studentIds.map((id) => col(db, session.collegeId, "students").doc(id).get()));
    // A batch that already has its faculty has its classes fixed per section: its students can't be moved, relabelled or removed.
    const locked = await lockedBatches(db, session.collegeId, groupId, term.semester, term.academicYear);
    const current = new Map<string, { subjectId: string; batch: string }>();
    if (locked.size > 0) {
      const docs = await db.getAll(...snaps.map((sn) => col(db, session.collegeId, "openElectiveEnrollments").doc(enrollmentId(groupId, term.academicYear, term.semester, sn.id))));
      for (const d of docs) if (d.exists) current.set(String(d.get("studentId")), { subjectId: String(d.get("subjectId") ?? ""), batch: String(d.get("electiveBatch") ?? "") });
    }
    const writer = new ChunkedBatch(db);
    const done: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    const now = new Date().toISOString();
    // Late joiners: one check per (subject, section) for the whole request.
    const joined = new Map<string, string | null>();
    const joinBlock = async (s: StudentRecord, subject: string) => {
      const status = studentBlock(s.status);
      if (status) return status;
      const [section] = (await placeInSections(db, session.collegeId, [s])).sections;
      if (!section) return "Section not found. Check the student's section";
      const key = `${subject}|${section.id}`;
      if (!joined.has(key)) {
        joined.set(key, await ensureSectionInBatch(db, session.collegeId,
          { groupId, subjectId: subject, batch: electiveBatch, academicYear: term.academicYear, semester: term.semester, section },
          { uid: session.uid, name: session.role }));
      }
      return joined.get(key)!;
    };
    for (const snap of snaps) {
      if (!snap.exists) { skipped.push({ id: snap.id, reason: "Student not found" }); continue; }
      const s = { ...(snap.data() as StudentRecord), id: snap.id };
      if (!(await auth.canEnroll(s))) { skipped.push({ id: s.id, reason: "Outside your department" }); continue; }
      if (!setBatch && subjectId && groupTerm.year && s.year !== groupTerm.year) { skipped.push({ id: s.id, reason: `Not in Year ${groupTerm.year}` }); continue; }
      const ref = col(db, session.collegeId, "openElectiveEnrollments").doc(enrollmentId(groupId, term.academicYear, term.semester, s.id));
      // Relabelling goes to the new label; removing or re-picking the subject clears the batch.
      const held = current.get(s.id);
      const lock = batchLockBlock(held?.batch ?? "", setBatch ? electiveBatch : "", locked.get(held?.subjectId ?? "") ?? new Set());
      if (lock) { skipped.push({ id: s.id, reason: lock }); continue; }
      if (setBatch) {
        if (!(await ref.get()).exists) { skipped.push({ id: s.id, reason: "Not enrolled in this group" }); continue; }
        if (held && !held.batch && locked.get(held.subjectId)?.has(electiveBatch)) {
          const block = await joinBlock(s, held.subjectId);
          if (block) { skipped.push({ id: s.id, reason: block }); continue; }
        }
        writer.update(ref, { electiveBatch });
        done.push(s.id);
        continue;
      }
      if (!subjectId) { writer.delete(ref); done.push(s.id); continue; }
      const block = studentBlock(s.status);
      if (block) { skipped.push({ id: s.id, reason: block }); continue; }
      // One subject per group: a student who already took another subject must have that pick removed first.
      // Checked and written together, so two people enrolling the same student can't both be told it worked.
      const refused = await db.runTransaction(async (tx) => {
        const existing = await tx.get(ref);
        if (move && !existing.exists) return "Not enrolled in this group";
        if (!move && existing.exists && existing.data()?.subjectId !== subjectId) return "Already enrolled in another subject of this group. Remove the pick first";
        if (existing.exists && existing.data()?.subjectId === subjectId) return null; // already in this subject: nothing to change (keeps its batch)
        tx.set(ref, {
          groupId, subjectId, studentId: s.id, studentName: s.name, rollNumber: s.rollNumber ?? "",
          department: s.department, section: s.section, year: s.year,
          academicYear: term.academicYear, semester: term.semester, enrolledAt: now, byUid: session.uid, byName: session.email,
        });
        return null;
      });
      if (refused) { skipped.push({ id: s.id, reason: refused }); continue; }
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
