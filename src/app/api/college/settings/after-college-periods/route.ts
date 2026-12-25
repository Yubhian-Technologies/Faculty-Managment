export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { afterCollegeLabel, cleanAfterCollegePeriods } from "@/lib/timetable/afterCollegePeriods";
import {
  afterCollegeRef, earliestCollegeEndTime, invalidateAfterCollegePeriods, loadAfterCollegeByYear, loadAfterCollegePeriods, usedAfterCollegeNumbers,
} from "@/lib/timetable/afterCollegePeriodsServer";

// After-college periods for Honors / Minor classes (lib/timetable/afterCollegePeriods.ts).
// One list per year of study. GET ?year=N -> { year, periods, earliestCollegeEnd, usedPeriods, canEdit }
// PUT { year, periods: [{ startTime, endTime }] } (College Office, College Admin / Principal) -> { periods }
//   A period an Honors / Minor class holds can be re-timed (the classes follow it) but not removed until it is taken off those classes.

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

function yearOf(v: unknown): number | null {
  const y = Number(v);
  return Number.isInteger(y) && y >= 1 && y <= 8 ? y : null;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "HOD", "PANEL_MEMBER");
    // ?all=1: every year's list, read only - what a faculty timetable grid needs to name and time its After-College column.
    if (new URL(request.url).searchParams.get("all") === "1") {
      return NextResponse.json({ byYear: await loadAfterCollegeByYear(getAdminDb(), session.collegeId) });
    }
    if (session.role === "HOD" || session.role === "PANEL_MEMBER") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 403 });
    }
    const year = yearOf(new URL(request.url).searchParams.get("year"));
    if (!year) return NextResponse.json({ error: "Select a year." }, { status: 400 });
    const db = getAdminDb();
    const [periods, earliestCollegeEnd, usedPeriods] = await Promise.all([
      loadAfterCollegePeriods(db, session.collegeId, year), earliestCollegeEndTime(db, session.collegeId, year), usedAfterCollegeNumbers(db, session.collegeId, year),
    ]);
    return NextResponse.json({ year, periods, earliestCollegeEnd, usedPeriods, canEdit: session.role === "COLLEGE_OFFICE" || session.role === "PRINCIPAL" });
  } catch (err) {
    return fail(err, "settings/after-college-periods GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "COLLEGE_OFFICE");
    const raw = (await readJsonBody(request)) as { year?: unknown; periods?: unknown };
    const year = yearOf(raw.year);
    if (!year) return NextResponse.json({ error: "Select a year." }, { status: 400 });
    const db = getAdminDb();
    const earliestEnd = await earliestCollegeEndTime(db, session.collegeId, year);
    const clean = cleanAfterCollegePeriods(raw.periods, earliestEnd);
    if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });

    const [before, used] = await Promise.all([
      loadAfterCollegePeriods(db, session.collegeId, year), usedAfterCollegeNumbers(db, session.collegeId, year),
    ]);
    // A period in use can have its TIME changed (classes follow it: they keep only the period number); it cannot be removed.
    const locked = before.filter((p) => !clean.periods.some((n) => n.period === p.period) && used.includes(p.period)).map((p) => p.period);
    if (locked.length > 0) {
      return NextResponse.json({
        error: `Unable to remove ${locked.map(afterCollegeLabel).join(", ")}. Honors and Minor classes use ${locked.length === 1 ? "it" : "them"}. Take ${locked.length === 1 ? "it" : "them"} off those classes first.`,
      }, { status: 409 });
    }

    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    await afterCollegeRef(db, session.collegeId).set({ byYear: { [String(year)]: clean.periods }, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
    invalidateAfterCollegePeriods(session.collegeId);
    await writeAuditLogSafe(db, session.collegeId, {
      action: "AFTER_COLLEGE_PERIODS_CHANGED", performedBy: session.uid, performedByName: actor, targetId: "afterCollegePeriods",
      details: { year, from: before.map((p) => `${p.startTime}-${p.endTime}`), to: clean.periods.map((p) => `${p.startTime}-${p.endTime}`) },
    });
    return NextResponse.json({ year, periods: clean.periods });
  } catch (err) {
    return fail(err, "settings/after-college-periods PUT");
  }
}
