export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { actorName } from "@/lib/fees/http";
import { FieldValue } from "firebase-admin/firestore";
import { cleanCalendar, cleanRevision, resolveSemester, type AcademicCalendar } from "@/lib/college/academicCalendar";
import { fromStored, outsideSessionError, planSemesterWrite, sameSemesterDates, withSemesters, type SemesterDates } from "@/lib/college/semesterDates";
import { parseAcademicYearStart, resolveTimetableAcademicYear } from "@/lib/college/academicSession";
import type { CourseYearTiming, Department } from "@/types";

// Semester Changeover > Academic Calendar / Semester Configuration. colleges/{c}/academicCalendars/{id}.
// GET ?catalogId=                 -> that programme's calendars (Principal, VP, College Office, Academics, Super Admin look).
// POST { ...calendar, id?, rev?, courseIds }   -> create / update (Principal / College Admin / Super Admin). Departments that
//      follow it are taken off any other calendar of the same programme + academic year + year of study (one calendar each).
//      An update needs the `rev` it was read at (409 otherwise).
// POST { action: "apply", calendarId, courseIds? } -> writes the calendar's semester dates (from its mapping, never from the
//      browser) into each following department's course-year timings, in one batch, through the same rules as Semester Dates.
// POST { ...calendar, id, rev, saveAs: "REVISED", reason } -> saves the REVISED calendar beside the original (the original is
//      not touched; students see the revised one, staff see both).
// DELETE ?id=                     -> removes the calendar only; semester dates already applied stay as they are.
// DELETE ?id=&revision=1          -> removes only the revised calendar; the original stays.

const unauthorized = () => NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
const failed = () => NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

class Refusal extends Error { constructor(message: string, readonly status: number) { super(message); } }

const calendars = (db: FirebaseFirestore.Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("academicCalendars");

function toJson(id: string, d: Record<string, unknown>): AcademicCalendar {
  const at = d.updatedAt as { toDate?: () => Date } | undefined;
  return { ...(d as Omit<AcademicCalendar, "id" | "updatedAt">), id, updatedAt: at?.toDate ? at.toDate().toISOString() : undefined };
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "ACADEMICS");
    const catalogId = new URL(request.url).searchParams.get("catalogId") ?? "";
    if (!catalogId) return bad("Select the programme.");
    const snap = await calendars(getAdminDb(), session.collegeId).where("catalogId", "==", catalogId).get();
    const list = snap.docs.map((d) => toJson(d.id, d.data())).sort((a, b) => b.academicYear.localeCompare(a.academicYear) || a.year - b.year);
    return NextResponse.json({ calendars: list });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/semester-changeover/calendar GET]", err);
    return failed();
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN"); // College Admin is normalized to PRINCIPAL
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const db = getAdminDb();
    if (body.action === "apply") return await apply(db, session, body);
    if (body.saveAs === "REVISED") return await saveRevision(db, session, body);

    const read = cleanCalendar(body);
    if (!read.ok) return bad(read.error);
    const cal = read.calendar;
    const courseIds = [...new Set((Array.isArray(body.courseIds) ? body.courseIds : []).map(String))];
    const id = typeof body.id === "string" && body.id ? body.id : "";
    const rev = Number(body.rev);

    const college = db.collection("colleges").doc(session.collegeId);
    // Only a department of this programme that has timings for this year can follow.
    const [courseSnap, timingSnap] = await Promise.all([
      college.collection("courses").where("catalogId", "==", cal.catalogId).get(),
      college.collection("courseYearTimings").where("year", "==", cal.year).get(),
    ]);
    if (!courseSnap.size) return bad("Programme not found. It may have been deleted.", 404);
    const own = new Set(courseSnap.docs.map((d) => d.id));
    const withTimings = new Set(timingSnap.docs.map((d) => String((d.data() as CourseYearTiming).courseId)));
    if (courseIds.some((c) => !own.has(c) || !withTimings.has(c))) return bad("A ticked department has no timings for this year. Set them on Semester Timings first, or untick it.");

    const col = calendars(db, session.collegeId);
    const now = new Date();
    const name = await actorName(db, session);
    const savedId = await db.runTransaction(async (tx) => {
      const ref = id ? col.doc(id) : col.doc();
      const mine = id ? await tx.get(ref) : null;
      if (mine && !mine.exists) throw new Refusal("Calendar not found. It may have been deleted.", 404);
      if (mine && (mine.data() as AcademicCalendar).catalogId !== cal.catalogId) throw new Refusal("This calendar belongs to another programme.", 400);
      if (mine && (mine.data() as AcademicCalendar).rev !== rev) throw new Refusal("This calendar was changed by someone else. Reload it and try again.", 409);
      const siblings = await tx.get(col.where("catalogId", "==", cal.catalogId));
      for (const o of siblings.docs) {
        const d = o.data() as AcademicCalendar;
        if (o.id === ref.id || d.academicYear !== cal.academicYear || d.year !== cal.year) continue;
        const kept = (d.courseIds ?? []).filter((c) => !courseIds.includes(c));
        if (kept.length !== (d.courseIds ?? []).length) tx.update(o.ref, { courseIds: kept, rev: (d.rev ?? 0) + 1, updatedAt: now });
      }
      // Saving the ORIGINAL never touches a revised calendar kept beside it (this write replaces the document).
      const revision = (mine?.data() as AcademicCalendar | undefined)?.revision;
      tx.set(ref, { ...cal, courseIds, ...(revision ? { revision } : {}), rev: mine ? rev + 1 : 1, updatedAt: now, updatedByName: name, updatedBy: session.uid });
      return ref.id;
    });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "ACADEMIC_CALENDAR_SAVED", performedBy: session.uid, performedByName: name, targetId: savedId,
      details: { academicYear: cal.academicYear, year: cal.year, departments: courseIds.length, created: !id },
    });
    return NextResponse.json({ id: savedId });
  } catch (err) {
    if (err instanceof Refusal) return bad(err.message, err.status);
    const b = badBodyResponse(err);
    if (b) return b;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/semester-changeover/calendar POST]", err);
    return failed();
  }
}

// Saves the REVISED calendar beside the original: only `revision` is written; the original rows, mapping, reference no.,
// date and the departments that follow it are left exactly as they were. Semester dates already applied are not changed
// (they keep following the original calendar until someone applies it again).
async function saveRevision(db: FirebaseFirestore.Firestore, session: Awaited<ReturnType<typeof requireCollegeMember>>, body: Record<string, unknown>) {
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return bad("Save the original calendar first; a revised calendar is made from a saved one.");
  const rev = Number(body.rev);
  const ref = calendars(db, session.collegeId).doc(id);
  const name = await actorName(db, session);
  const now = new Date();
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Refusal("Calendar not found. It may have been deleted.", 404);
    const orig = snap.data() as AcademicCalendar;
    if (orig.rev !== rev) throw new Refusal("This calendar was changed by someone else. Reload it and try again.", 409);
    const read = cleanRevision(body, orig);
    if (!read.ok) throw new Refusal(read.error, 400);
    tx.update(ref, { revision: { ...read.revision, revisedByName: name, revisedAt: now.toISOString() }, rev: (orig.rev ?? 0) + 1, updatedAt: now, updatedByName: name, updatedBy: session.uid });
    return { academicYear: orig.academicYear, year: orig.year, hadRevision: !!orig.revision, reason: read.revision.reason };
  });
  await writeAuditLogSafe(db, session.collegeId, {
    action: "ACADEMIC_CALENDAR_REVISED", performedBy: session.uid, performedByName: name, targetId: id,
    details: { academicYear: outcome.academicYear, year: outcome.year, updatedExisting: outcome.hadRevision, reason: outcome.reason },
  });
  return NextResponse.json({ id });
}

async function apply(db: FirebaseFirestore.Firestore, session: Awaited<ReturnType<typeof requireCollegeMember>>, body: Record<string, unknown>) {
  const college = db.collection("colleges").doc(session.collegeId);
  const snap = await calendars(db, session.collegeId).doc(String(body.calendarId ?? "_")).get();
  if (!snap.exists) return bad("Calendar not found. It may have been deleted.", 404);
  const cal = toJson(snap.id, snap.data()!);

  const cur = (await college.collection("academicSessions").where("isCurrent", "==", true).limit(1).get()).docs[0]?.data() as { label?: string; startDate?: string; endDate?: string } | undefined;
  const currentLabel = resolveTimetableAcademicYear(cur?.label);
  if (parseAcademicYearStart(cal.academicYear) !== parseAcademicYearStart(currentLabel)) {
    return bad(`Semester dates are set for the current academic year (${currentLabel}). This calendar is for ${cal.academicYear}; apply it once that year is current.`);
  }
  const dates: SemesterDates[] = [];
  for (const s of cal.semesters) {
    const r = resolveSemester(s, cal.year);
    if (!r.ok) return bad(r.error);
    dates.push(r.dates);
  }
  const outside = outsideSessionError(dates, cur, cal.year);
  if (outside) return bad(outside);

  const asked = Array.isArray(body.courseIds) ? body.courseIds.map(String) : cal.courseIds;
  const targets = asked.filter((c) => cal.courseIds.includes(c));
  if (!targets.length) return bad("No department follows this calendar. Tick the departments first.");

  const [timingSnap, depts] = await Promise.all([college.collection("courseYearTimings").where("year", "==", cal.year).get(), college.collection("departments").get()]);
  const deptName = new Map(depts.docs.map((d) => [d.id, String((d.data() as Department).name ?? "")]));
  const timings = timingSnap.docs.map((d) => ({ ...(d.data() as CourseYearTiming), id: d.id }));
  const plans: { ref: FirebaseFirestore.DocumentReference; department: string; write: ReturnType<typeof planSemesterWrite> }[] = [];
  const unchanged: string[] = [];
  const problems: string[] = [];
  for (const courseId of targets) {
    const t = timings.find((x) => x.courseId === courseId);
    if (!t) { problems.push(`A department has no timings for Year ${cal.year}. Set them on Semester Timings first.`); continue; }
    const department = deptName.get(t.departmentId) ?? courseId;
    const stored = fromStored(t.semesters);
    if (sameSemesterDates(stored.filter((s) => dates.some((d) => d.semester === s.semester)), dates)) { unchanged.push(department); continue; }
    // All the calendar's semesters replace the stored ones together, and only the result is checked.
    const w = withSemesters(stored, dates, cal.year);
    if (!w.ok) { problems.push(`${department}: ${w.error}`); continue; }
    plans.push({ ref: college.collection("courseYearTimings").doc(t.id), department, write: planSemesterWrite(t, w.semesters, cur?.label) });
  }
  if (problems.length) return NextResponse.json({ error: problems[0], problems }, { status: 400 });

  const now = new Date();
  const batch = db.batch();
  for (const p of plans) batch.update(p.ref, { semesters: p.write.semesters, ...(p.write.pastSemesters ? { pastSemesters: p.write.pastSemesters } : {}), updatedAt: now });
  if (plans.length) await batch.commit();
  await writeAuditLogSafe(db, session.collegeId, {
    action: "SEMESTER_DATES_SET", performedBy: session.uid, performedByName: await actorName(db, session), targetId: `${cal.catalogId}__y${cal.year}`,
    details: { via: "Academic Calendar", academicYear: cal.academicYear, semesters: dates.map((d) => `${d.semester}: ${d.start} / class work ${d.classWorkStart} to ${d.classWorkEnd} / ${d.end}`), departments: plans.map((p) => p.department) },
  });
  return NextResponse.json({ updated: plans.map((p) => p.department), unchanged });
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) return bad("Calendar not found. It may have been deleted.", 404);
    const db = getAdminDb();
    const ref = calendars(db, session.collegeId).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return bad("Calendar not found. It may have been deleted.", 404);
    // ?revision=1 removes only the revised calendar: the original stays, and students see it again.
    if (new URL(request.url).searchParams.get("revision") === "1") {
      const cur = snap.data() as AcademicCalendar;
      if (!cur.revision) return bad("This calendar has no revised version.", 404);
      await ref.update({ revision: FieldValue.delete(), rev: (cur.rev ?? 0) + 1, updatedAt: new Date() });
      await writeAuditLogSafe(db, session.collegeId, { action: "ACADEMIC_CALENDAR_REVISION_REMOVED", performedBy: session.uid, performedByName: await actorName(db, session), targetId: id, details: { academicYear: cur.academicYear, year: cur.year } });
      return NextResponse.json({ ok: true });
    }
    await ref.delete();
    const d = snap.data() as AcademicCalendar;
    await writeAuditLogSafe(db, session.collegeId, { action: "ACADEMIC_CALENDAR_DELETED", performedBy: session.uid, performedByName: await actorName(db, session), targetId: id, details: { academicYear: d.academicYear, year: d.year } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return unauthorized();
    console.error("[college/semester-changeover/calendar DELETE]", err);
    return failed();
  }
}
