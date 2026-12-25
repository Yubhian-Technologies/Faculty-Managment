export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { cleanAfterTimes, numberAfterPeriods, timesForYear, type AfterCollegeSettings, type AfterTime } from "@/lib/timetable/afterCollege";
import type { CourseYearTiming, PeriodTiming } from "@/types";

const ref = (collegeId: string) => getAdminDb().collection("colleges").doc(collegeId).collection("settings").doc("afterCollegePeriods");

function failed(err: unknown, label: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(label, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

const timesOnly = (list: { startTime: string; endTime: string }[] | undefined): AfterTime[] => (list ?? []).map((p) => ({ startTime: p.startTime, endTime: p.endTime }));

// GET { periods, byYear } - the college's default times, and the years that have a list of their own.
export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "HOD");
    const data = ((await ref(session.collegeId).get()).data() ?? {}) as AfterCollegeSettings;
    const byYear = Object.fromEntries(Object.entries(data.byYear ?? {}).map(([y, list]) => [y, timesOnly(list)]));
    return NextResponse.json({ periods: timesOnly(data.periods), byYear });
  } catch (err) {
    return failed(err, "[after-college-periods GET]");
  }
}

// { year: 1-6 | null, periods: [{ startTime, endTime }] | null } - the list for ONE scope: a year of study, or (year null)
// the college default that every year without its own list follows. `periods: null` with a year removes that year's own
// list. Saved in the settings and onto every course-year it applies to, numbered after that course-year's own day.
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { year?: unknown; periods?: unknown };
    const year = body.year === null || body.year === undefined ? null : Number(body.year);
    if (year !== null && (!Number.isInteger(year) || year < 1 || year > 6)) return NextResponse.json({ error: "Select a valid year." }, { status: 400 });
    if (year === null && body.periods === null) return NextResponse.json({ error: "Enter the after-college periods." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [saved, timingSnap] = await Promise.all([ref(session.collegeId).get(), college.collection("courseYearTimings").get()]);
    const current = (saved.data() ?? {}) as AfterCollegeSettings;
    const timings = timingSnap.docs.map((d) => ({ ref: d.ref, data: d.data() as CourseYearTiming }));
    if (timings.length === 0) return NextResponse.json({ error: "Set the college timings before adding after-college periods." }, { status: 409 });

    const byYear = Object.fromEntries(Object.entries(current.byYear ?? {}).map(([y, list]) => [y, timesOnly(list)]));
    let defaults = timesOnly(current.periods);
    // The course-years this save changes, and the latest the college day ends among them.
    let scope: typeof timings;
    if (year === null) {
      scope = timings.filter((t) => !byYear[String(t.data.year)]);
    } else {
      scope = timings.filter((t) => Number(t.data.year) === year);
      if (scope.length === 0) return NextResponse.json({ error: "No timings are set for that year yet." }, { status: 409 });
    }
    if (body.periods === null) {
      delete byYear[String(year)];
      scope = timings.filter((t) => Number(t.data.year) === year);
    } else {
      const checked = cleanAfterTimes(body.periods, scope.map((t) => t.data.collegeEndTime ?? "").sort().at(-1) ?? "");
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      if (year === null) defaults = checked.times;
      else byYear[String(year)] = checked.times;
    }
    const next: AfterCollegeSettings = { periods: defaults, byYear };

    // A year dropping back to the college default can't start before that year's own day ends.
    const writer = new ChunkedBatch(db);
    for (const t of scope) {
      const after = numberAfterPeriods(timesForYear(next, Number(t.data.year)), t.data);
      const before = t.data.afterPeriods ?? [];
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      const latestEnd = t.data.collegeEndTime ?? "";
      if (latestEnd && after.some((p) => p.startTime < latestEnd)) {
        return NextResponse.json({ error: `After-college periods start at or after ${latestEnd}, when the college day ends for Year ${t.data.year}.` }, { status: 400 });
      }
      const gone = before.map((p: PeriodTiming) => p.period).filter((n: number) => !after.some((p) => p.period === n));
      for (const periodNumber of gone) {
        const used = await college.collection("timetableSlots")
          .where("courseId", "==", t.data.courseId).where("year", "==", Number(t.data.year)).where("periodNumber", "==", periodNumber).limit(1).get();
        if (!used.empty) return NextResponse.json({ error: `Period ${periodNumber} has classes placed in it for Year ${t.data.year}. Remove those periods from the classes first.` }, { status: 409 });
      }
      writer.update(t.ref, { afterPeriods: after });
    }
    writer.set(ref(session.collegeId), { periods: next.periods, byYear: next.byYear, updatedBy: session.uid, updatedAt: new Date() });
    await writer.commit();
    await writeAuditLogSafe(db, session.collegeId, {
      action: "AFTER_COLLEGE_PERIODS_SET", performedBy: session.uid, performedByName: session.email || session.role, targetId: "afterCollegePeriods",
      details: {
        scope: year === null ? "College default" : `Year ${year}`,
        periods: body.periods === null ? "Back to the college default" : (year === null ? defaults : byYear[String(year)]).map((p) => `${p.startTime}-${p.endTime}`),
      },
    });
    return NextResponse.json({ periods: next.periods, byYear: next.byYear });
  } catch (err) {
    return failed(err, "[after-college-periods PUT]");
  }
}
