export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody, badBodyResponse } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { istDateKey } from "@/lib/attendance/istTime";
import { presentCountOf } from "@/lib/studentAttendance/onDuty";
import { applyTallyDeltaInTx } from "@/lib/studentAttendance/dayTally";
import { dayCodeOf, marksError, splitBySection, type BatchStudent, type GroupMark } from "@/lib/openElectives/groupAttendance";
import type { StudentAttendanceSession } from "@/types";

// Attendance for ONE elective batch of a group period, marked once. The batch's students come from several sections;
// the list is saved as one ordinary SUBMITTED session per section, so reports, percentages and each student's own
// attendance read it exactly like any class. Re-submitting the same date replaces the earlier marks (tally corrected).
// ponytail: today and the last 3 days only; the period's own clock window is not checked - add it if early marking is a problem.
const BACK_DAYS = 3;

const sessionId = (slotId: string, batch: string, date: string, sectionId: string) => `elective_${slotId}_${batch}_${date}_${sectionId}`;

function dateError(date: string, slotDay: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Select a date.";
  if (dayCodeOf(date) !== slotDay) return "That date is not a day this elective period is held on.";
  const today = istDateKey(new Date());
  if (date > today) return "Attendance cannot be marked for a future date.";
  const oldest = istDateKey(new Date(Date.now() - BACK_DAYS * 86400000));
  if (date < oldest) return `Attendance can be marked for today and the last ${BACK_DAYS} days only.`;
  return null;
}

/** The slot, the caller's own batch of it, and that batch's students with their section. */
async function load(session: { collegeId: string; uid: string }, slotId: string, batch: string) {
  const db = getAdminDb();
  const collegeRef = db.collection("colleges").doc(session.collegeId);
  const slotSnap = await collegeRef.collection("openElectiveSlots").doc(slotId).get();
  if (!slotSnap.exists) return { error: "Elective period not found. It may have been deleted.", status: 404 as const };
  const slot = slotSnap.data() as {
    groupId: string; academicYear: string; semester: number; day: string; periodNumber: number;
    memberSections?: { id: string; department: string; name: string; courseId: string; year: number }[];
    batches: { batch: string; facultyId: string; facultyName: string; subjectId: string; subjectName: string; subjectCode: string }[];
  };
  const mine = slot.batches.find((b) => b.batch === batch);
  const facultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
  if (!mine || !facultyId || mine.facultyId !== facultyId) return { error: "This batch is not yours to mark.", status: 403 as const };

  const enrolled = await collegeRef.collection("openElectiveEnrollments")
    .where("groupId", "==", slot.groupId).where("academicYear", "==", slot.academicYear).where("semester", "==", slot.semester)
    .where("electiveBatch", "==", batch).get();
  const snaps = await Promise.all(enrolled.docs.filter((d) => d.get("subjectId") === mine.subjectId)
    .map((d) => collegeRef.collection("students").doc(String(d.get("studentId"))).get()));
  const sections = slot.memberSections ?? [];
  const students: BatchStudent[] = [];
  for (const s of snaps) {
    if (!s.exists || s.get("status") === "DETAINED" || s.get("status") === "DISCONTINUED") continue;
    const sec = sections.find((m) => m.name === s.get("section") && m.year === s.get("year") && m.courseId === s.get("courseId"));
    if (!sec) return { error: `Unable to find the section of ${String(s.get("name") ?? "a student")}. Ask the HOD to check the elective period.`, status: 409 as const };
    students.push({ id: s.id, rollNumber: String(s.get("rollNumber") ?? ""), name: String(s.get("name") ?? ""), sectionId: sec.id });
  }
  return { db, collegeRef, slot, mine, facultyId, students, sections };
}

// ?slotId&batch&date -> the batch's students and any marks already saved for that date.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const url = new URL(request.url);
    const slotId = url.searchParams.get("slotId") ?? "";
    const batch = url.searchParams.get("batch") ?? "";
    const date = url.searchParams.get("date") ?? "";
    const ctx = await load(session, slotId, batch);
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const bad = dateError(date, ctx.slot.day);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
    const saved = new Map<string, string | null>();
    const sectionIds = [...new Set(ctx.students.map((s) => s.sectionId))];
    for (const sid of sectionIds) {
      const snap = await ctx.collegeRef.collection("studentAttendance").doc(sessionId(slotId, batch, date, sid)).get();
      for (const e of ((snap.get("entries") ?? []) as { studentId: string; status: string | null }[])) saved.set(e.studentId, e.status);
    }
    return NextResponse.json({
      subjectName: ctx.mine.subjectName, subjectCode: ctx.mine.subjectCode, periodNumber: ctx.slot.periodNumber,
      submitted: saved.size > 0,
      students: ctx.students.map((s) => ({ ...s, status: saved.get(s.id) ?? null })),
    });
  } catch (err) {
    return errorResponse(err, "[open-elective-attendance GET]");
  }
}

// { slotId, batch, date, marks: { [studentId]: "PRESENT" | "ABSENT" } } - every student of the batch.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const slotId = String(body.slotId ?? "");
    const batch = String(body.batch ?? "");
    const date = String(body.date ?? "");
    const marks = (body.marks && typeof body.marks === "object" ? body.marks : {}) as Record<string, unknown>;
    const ctx = await load(session, slotId, batch);
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    const bad = dateError(date, ctx.slot.day) ?? marksError(ctx.students, marks);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });

    const bySection = splitBySection(ctx.students, marks as Record<string, GroupMark>);
    const now = new Date();
    const writer = ctx.db.batch();
    for (const [sectionId, entries] of bySection) {
      const section = ctx.sections.find((s) => s.id === sectionId)!;
      const ref = ctx.collegeRef.collection("studentAttendance").doc(sessionId(slotId, batch, date, sectionId));
      const before = await ref.get();
      const doc = {
        collegeId: session.collegeId, department: section.department,
        assignmentId: `elective_${slotId}_${ctx.facultyId}`, sectionId, sectionName: section.name, year: section.year,
        semester: ctx.slot.semester, academicYear: ctx.slot.academicYear,
        subjectId: ctx.mine.subjectId, subjectName: ctx.mine.subjectName, subjectCode: ctx.mine.subjectCode,
        facultyId: session.uid, facultyName: ctx.mine.facultyName,
        date, periodNumber: ctx.slot.periodNumber, labBatch: batch,
        electiveSlotId: slotId, electiveGroupId: ctx.slot.groupId,
        status: "SUBMITTED" as const, entries, totalStudents: entries.length, presentCount: presentCountOf(entries),
        classNotes: "", submittedAt: now, createdAt: before.exists ? before.get("createdAt") : now, updatedAt: now,
      };
      writer.set(ref, doc);
      applyTallyDeltaInTx(writer, ctx.db, session.collegeId, before.exists ? (before.data() as StudentAttendanceSession) : null, doc as unknown as StudentAttendanceSession);
    }
    await writer.commit();
    return NextResponse.json({ saved: ctx.students.length, sections: bySection.size });
  } catch (err) {
    return errorResponse(err, "[open-elective-attendance POST]");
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
