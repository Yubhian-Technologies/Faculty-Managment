export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { programmeErrorResponse } from "@/lib/programmes/access";
import { termSessions } from "@/lib/programmes/summary";
import { correctionRefusal, editableIds, loadCorrection } from "@/lib/programmes/correction";
import { batchPlans, college, sortedBatches, type ProgrammeClassDoc } from "@/lib/programmes/server";
import { cleanProgrammeBatch, PROGRAMME_BATCH, PROGRAMME_LABELS } from "@/lib/programmes/rules";
import { mergeMarkUpdates, presentCountOf } from "@/lib/studentAttendance/onDuty";
import { MAX_LATE_REASON } from "@/lib/studentAttendance/lateMark";

const MAX_CLASS_NOTES = 5000;

// GET -> the classes the caller may correct.
// GET ?classId&semester -> that class's posted periods.
// GET ?classId&semester&date&periodNumber&batch? -> the list of one period of one batch (batch 1 when left out).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL");
    const db = getAdminDb();
    const c = college(db, session.collegeId);
    const academicYear = await resolveCollegeAcademicYear(db, session.collegeId);
    const url = new URL(request.url);
    const classId = url.searchParams.get("classId") ?? "";
    const semester = Number(url.searchParams.get("semester"));
    const date = url.searchParams.get("date") ?? "";

    if (!classId) {
      const all = (await c.collection("programmeClasses").where("academicYear", "==", academicYear).get()).docs.map((d) => d.data() as ProgrammeClassDoc);
      const mine: ProgrammeClassDoc[] = [];
      for (const k of all) if (!(await correctionRefusal(db, session, k))) mine.push(k);
      const classes = await Promise.all(mine.map(async (k) => ({
        classId: k.classId, semester: k.semester, kind: PROGRAMME_LABELS[k.programme], department: k.department,
        batches: sortedBatches(Object.keys(batchPlans(k))),
        subjectName: String((await c.collection("subjects").doc(k.subjectId).get()).get("name") ?? ""),
      })));
      return NextResponse.json({ classes });
    }

    const term = { academicYear, semester };
    if (date) {
      const ctx = await loadCorrection(db, session, classId, term, date, Number(url.searchParams.get("periodNumber")), new Date(), cleanProgrammeBatch(url.searchParams.get("batch")));
      if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
      const editable = editableIds(ctx.entries);
      return NextResponse.json({
        posted: !!ctx.saved, classNotes: ctx.saved?.classNotes ?? "", version: ctx.saved?.updatedAt?.toMillis() ?? 0,
        students: ctx.entries.map((e) => ({ id: e.studentId, rollNumber: e.rollNumber, name: e.name, status: e.status, locked: !editable.has(e.studentId) })),
      });
    }

    // This term's periods only (lib/programmes/summary.ts termSessions), not every year's.
    const sessions = (await termSessions(db, session.collegeId, classId, term)) as FirebaseFirestore.DocumentData[];
    if (sessions.length) {
      const klass = (await c.collection("programmeClasses").where("classId", "==", classId).get()).docs
        .map((d) => d.data() as ProgrammeClassDoc).find((k) => k.academicYear === academicYear && k.semester === semester);
      const refusal = klass ? await correctionRefusal(db, session, klass) : "That class is not in your department.";
      if (refusal) return NextResponse.json({ error: refusal }, { status: 403 });
    }
    return NextResponse.json({
      sessions: sessions
        .map((s) => ({ date: String(s.date), batch: String(s.batch ?? PROGRAMME_BATCH), periodNumber: Number(s.periodNumber), present: Number(s.presentCount), total: Number(s.totalStudents), lateReason: s.lateMark?.reason ?? "", correctedBy: s.correctedByName ?? "" }))
        .sort((a, b) => b.date.localeCompare(a.date) || a.periodNumber - b.periodNumber),
    });
  } catch (err) {
    return programmeErrorResponse(err, "[programme-attendance/correction GET]");
  }
}

// { classId, semester, batch?, date, periodNumber, marks: { [studentId]: "PRESENT" | "ABSENT" }, classNotes, reason, version }
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL");
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    const c = college(db, session.collegeId);
    const classId = String(body.classId ?? "");
    const date = String(body.date ?? "");
    const periodNumber = Number(body.periodNumber);
    const term = { academicYear: await resolveCollegeAcademicYear(db, session.collegeId), semester: Number(body.semester) };
    const ctx = await loadCorrection(db, session, classId, term, date, periodNumber, new Date(), cleanProgrammeBatch(body.batch));
    if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });

    const reason = String(body.reason ?? "").trim().slice(0, MAX_LATE_REASON);
    if (!reason) return NextResponse.json({ error: "Enter the reason for this correction." }, { status: 400 });
    const classNotes = String(body.classNotes ?? "").trim();
    if (!classNotes) return NextResponse.json({ error: "Enter the Record of the Class Work." }, { status: 400 });
    if (classNotes.length > MAX_CLASS_NOTES) return NextResponse.json({ error: `The Record of the Class Work can be at most ${MAX_CLASS_NOTES} characters.` }, { status: 400 });
    const raw = (body.marks && typeof body.marks === "object" ? body.marks : {}) as Record<string, unknown>;

    const now = new Date();
    const name = String((await c.collection("users").doc(session.uid).get()).get("name") ?? "");
    const facultyUid = ctx.plan.facultyId ? String((await c.collection("facultyMembers").doc(ctx.plan.facultyId).get()).get("userUid") ?? "") : "";
    const subject = await c.collection("subjects").doc(ctx.klass.subjectId).get();

    const result = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ctx.ref);
      const version = fresh.exists ? (fresh.get("updatedAt") as { toMillis(): number } | undefined)?.toMillis() ?? 0 : 0;
      if (version !== Number(body.version ?? 0)) return { error: "This attendance was updated elsewhere. Reload and try again.", status: 409 };
      const before = fresh.exists ? (fresh.get("entries") as typeof ctx.entries) : ctx.entries;
      const editable = editableIds(before);
      const marks = new Map<string, "PRESENT" | "ABSENT">();
      for (const id of editable) {
        const v = raw[id];
        if (v !== "PRESENT" && v !== "ABSENT") return { error: "Mark every student before saving.", status: 400 };
        marks.set(id, v);
      }
      const entries = mergeMarkUpdates(before, marks);
      const changes = entries.filter((e, i) => e.status !== (fresh.exists ? before[i].status : null))
        .slice(0, 200).map((e) => ({ studentId: e.studentId, from: fresh.exists ? before.find((b) => b.studentId === e.studentId)?.status ?? null : null, to: e.status }));
      tx.set(ctx.ref, {
        ...(fresh.exists ? {} : {
          collegeId: session.collegeId, classId, programme: ctx.klass.programme, subjectId: ctx.klass.subjectId,
          subjectName: String(subject.get("name") ?? ""), subjectCode: String(subject.get("code") ?? ""),
          semester: term.semester, academicYear: term.academicYear, batch: ctx.batch, facultyId: facultyUid, facultyName: ctx.plan.facultyName ?? "",
          date, periodNumber, status: "SUBMITTED", postedBy: "OFFICE", submittedAt: now, createdAt: now,
        }),
        entries, totalStudents: entries.length, presentCount: presentCountOf(entries), classNotes,
        correctedByUid: session.uid, correctedByName: name, correctionReason: reason, updatedAt: now,
        ...(session.role === "PRINCIPAL" ? { adminUpdated: { byUid: session.uid, byName: name, at: now } } : {}),
      }, { merge: true });
      tx.set(c.collection("auditLogs").doc(), {
        collegeId: session.collegeId, action: "STUDENT_ATTENDANCE_OFFICE_CORRECTED", performedBy: session.uid, performedByName: name,
        targetId: ctx.ref.id,
        details: { programme: ctx.klass.programme, facultyName: ctx.plan.facultyName ?? "", batch: ctx.batch, date, periodNumber, subjectName: String(subject.get("name") ?? ""), reason, previouslySubmitted: fresh.exists, changes },
        timestamp: now,
      });
      return { saved: entries.length };
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (err) {
    return programmeErrorResponse(err, "[programme-attendance/correction POST]");
  }
}
