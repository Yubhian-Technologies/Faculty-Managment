export const dynamic = "force-dynamic";
// A whole group for a whole month: leave balances are committed one request at a time.
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { dayView, monthlyRoster, rangeView, runMonthlyUpload } from "@/lib/faculty/monthlyUpload";
import { isMonthKey, type UploadRow } from "@/lib/faculty/monthlyUploadSheet";
import { isPeriod, staffSummary } from "@/lib/faculty/staffSummary";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { todayISODate } from "@/lib/leave/dayCounter";

// GET  ?month=YYYY-MM            the people the month's sheet lists (College / Admin faculty, Admin supporting staff).
// GET  ?date=YYYY-MM-DD          the same people with what that day already holds (the tick list).
// GET  ?from=&to=                the same for every date of a range of up to 31 days (the grid).
// GET  ?summary=YYYY-MM | YYYY   their totals for a month or a year.
// POST { month, rows, apply }    apply false = preview only; true = record it (replaces an earlier upload of the month).
// POST { date, marks }           saves one day from the tick list; the other days are not touched.
// POST { marks: [{..., date}] }  saves the changed cells of the grid (one month at a time); nothing else is touched.
const ROLES = ["COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL"] as const;
const LOCK_MS = 10 * 60_000;

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

const isDay = (d: string) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d) && d <= todayISODate();
/** Every date from `from` to `to`, or none when the range is not usable. */
function datesBetween(from: string, to: string): string[] {
  if (!isDay(from) || !isDay(to) || from > to) return [];
  const dates: string[] = [];
  for (let t = Date.parse(from); dates.length <= 31 && t <= Date.parse(to); t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates.length > 31 ? [] : dates;
}
const monthError = (month: string) =>
  !isMonthKey(month) ? "Select a month." : month > todayISODate().slice(0, 7) ? "Select this month or an earlier one." : null;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const params = new URL(request.url).searchParams;
    const summary = params.get("summary");
    if (summary !== null) {
      if (!isPeriod(summary) || summary > todayISODate().slice(0, summary.length)) return NextResponse.json({ error: "Select a month or year up to today." }, { status: 400 });
      return NextResponse.json({ rows: await staffSummary(getAdminDb(), session.collegeId, summary) });
    }
    const date = params.get("date");
    if (date !== null) {
      if (!isDay(date)) return NextResponse.json({ error: "Select today or an earlier date." }, { status: 400 });
      return NextResponse.json({ rows: await dayView(getAdminDb(), session.collegeId, date) });
    }
    const from = params.get("from");
    if (from !== null) {
      const dates = datesBetween(from, params.get("to") ?? "");
      if (!dates.length) return NextResponse.json({ error: "Select a From Date and To Date up to today, at most 31 days apart." }, { status: 400 });
      return NextResponse.json({ dates, rows: await rangeView(getAdminDb(), session.collegeId, dates) });
    }
    const month = params.get("month") ?? "";
    const problem = monthError(month);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const db = getAdminDb();
    const [{ people, skipped }, last, groupsOn] = await Promise.all([
      monthlyRoster(db, session.collegeId, month),
      db.collection("colleges").doc(session.collegeId).collection("officeAttendanceUploads").doc(month).get(),
      facultyGroupsOn(db, session.collegeId),
    ]);
    const uploadedAt = (last.get("uploadedAt") as { toDate?: () => Date } | undefined)?.toDate?.();
    return NextResponse.json({
      people: people.map(({ employeeId, name, department, groupLabel, staffType, category, designation, offDates }) =>
        ({ employeeId, name, department, groupLabel, staffType, category, designation, offDates })),
      skipped, groupsOn,
      lastUpload: uploadedAt ? { at: uploadedAt.toISOString(), byName: String(last.get("uploadedByName") ?? "") } : null,
    });
  } catch (err) {
    return fail(err, "college/faculty-monthly-attendance GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { month?: unknown; rows?: unknown; apply?: unknown; date?: unknown; marks?: unknown };
    const onScreen = body.marks !== undefined;
    const date = typeof body.date === "string" ? body.date : "";
    const marks = (Array.isArray(body.marks) ? (body.marks as { employeeId?: unknown; code?: unknown; date?: unknown }[]) : [])
      .map((m) => ({ employeeId: m?.employeeId, code: m?.code, date: typeof m?.date === "string" ? m.date : date }));
    if (onScreen && (!marks.length || marks.length > 500 * 31 || marks.some((m) => typeof m.employeeId !== "string" || typeof m.code !== "string" || !m.code))) {
      return NextResponse.json({ error: "Mark at least one person." }, { status: 400 });
    }
    if (marks.some((m) => !isDay(m.date))) return NextResponse.json({ error: "Select today or an earlier date." }, { status: 400 });
    const month = onScreen ? marks[0].date.slice(0, 7) : typeof body.month === "string" ? body.month : "";
    if (marks.some((m) => !m.date.startsWith(month))) return NextResponse.json({ error: "Save one month at a time." }, { status: 400 });
    const problem = monthError(month);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const byPerson = new Map<string, Record<string, string>>();
    for (const m of marks) byPerson.set(m.employeeId as string, { ...byPerson.get(m.employeeId as string), [m.date]: m.code as string });
    const rows: UploadRow[] = onScreen
      ? [...byPerson].map(([employeeId, days], i) => ({ row: i + 1, employeeId, days }))
      : Array.isArray(body.rows) ? (body.rows as UploadRow[]) : [];
    if (!rows.length) return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    if (rows.length > 500) return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    if (rows.some((r) => !r || typeof r.employeeId !== "string" || typeof r.days !== "object" || !r.days || Object.values(r.days).some((v) => typeof v !== "string"))) {
      return NextResponse.json({ error: "Unable to read the file. Download the sheet again and fill that." }, { status: 400 });
    }

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const actorName = String((await college.collection("users").doc(session.uid).get()).get("name") ?? "College Office");
    const input = { db, collegeId: session.collegeId, month, rows, onlyMarked: onScreen, actor: { uid: session.uid, name: actorName } };
    if (!onScreen && body.apply !== true) return NextResponse.json(await runMonthlyUpload({ ...input, apply: false }));

    // One upload of a month at a time: two together would commit the same leave twice.
    const lock = college.collection("officeAttendanceUploads").doc(month);
    const taken = await db.runTransaction(async (tx) => {
      const since = (await tx.get(lock)).get("lockedAt") as { toDate?: () => Date } | null | undefined;
      const at = since?.toDate?.();
      if (at && Date.now() - at.getTime() < LOCK_MS) return false;
      tx.set(lock, { lockedAt: new Date() }, { merge: true });
      return true;
    });
    if (!taken) return NextResponse.json({ error: "This month is being uploaded now. Try again in a few minutes." }, { status: 409 });
    try {
      const result = await runMonthlyUpload({ ...input, apply: true });
      // "Last uploaded" is about the sheet; marking on screen is only in the audit log.
      if (!onScreen) await lock.set({ uploadedAt: new Date(), uploadedBy: session.uid, uploadedByName: actorName, people: result.people.length }, { merge: true });
      await writeAuditLogSafe(db, session.collegeId, {
        action: "OFFICE_MONTHLY_ATTENDANCE_UPLOADED", performedBy: session.uid, performedByName: actorName, targetId: month,
        details: { month, ...(onScreen ? { dates: [...new Set(marks.map((m) => m.date))].sort() } : {}), people: result.people.length, failed: result.failed.length },
      });
      return NextResponse.json(result);
    } finally {
      await lock.set({ lockedAt: null }, { merge: true });
    }
  } catch (err) {
    return fail(err, "college/faculty-monthly-attendance POST");
  }
}
