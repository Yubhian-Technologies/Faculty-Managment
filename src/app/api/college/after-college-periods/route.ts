export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { afterPeriodsFor, allAfterPeriods, cleanAfterTimes, courseYearKey, courseYearSemesterKey, yearSemesterKey, type AfterCollegeSettings, type AfterTime } from "@/lib/timetable/afterCollege";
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
const mapOf = (m: Record<string, AfterTime[]> | undefined) => Object.fromEntries(Object.entries(m ?? {}).map(([k, list]) => [k, timesOnly(list)]));
const viewOf = (s: AfterCollegeSettings) => ({
  periods: timesOnly(s.periods), byYear: mapOf(s.byYear), byCourseYear: mapOf(s.byCourseYear),
  bySemester: mapOf(s.bySemester), byCourseYearSemester: mapOf(s.byCourseYearSemester),
});

// GET { periods, byYear, byCourseYear, bySemester, byCourseYearSemester } - the college's default times, the years with a
// list of their own, the department course-years (`courseId_year`) with one, and the same two per semester
// (`year_sN`, `courseId_year_sN`).
export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "HOD");
    const data = ((await ref(session.collegeId).get()).data() ?? {}) as AfterCollegeSettings;
    return NextResponse.json(viewOf(data));
  } catch (err) {
    return failed(err, "[after-college-periods GET]");
  }
}

// { year: 1-6 | null, semester?: number, courseIds?: string[], periods: [{ startTime, endTime }] | null } - the list for ONE scope: the whole
// year of study (no courseIds: every department follows it, and any department's own hours of that year are dropped), only
// the named departments of that year (courseIds), or (year null) the college default that every year without its own list
// follows. `periods: null` removes the own list of that scope. Saved in the settings and onto every course-year it applies
// to, numbered after that course-year's own day. With `semester` the list is that semester's own (of the year, or of the
// named departments), which wins over the year's / departments' list in that semester only; `periods: null` then sends
// that semester back to the hours the year follows.
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { year?: unknown; periods?: unknown; courseIds?: unknown; semester?: unknown };
    const year = body.year === null || body.year === undefined ? null : Number(body.year);
    if (year !== null && (!Number.isInteger(year) || year < 1 || year > 6)) return NextResponse.json({ error: "Select a valid year." }, { status: 400 });
    const semester = body.semester === null || body.semester === undefined || body.semester === "" ? null : Number(body.semester);
    if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 12)) return NextResponse.json({ error: "Select a valid semester." }, { status: 400 });
    if (semester !== null && year === null) return NextResponse.json({ error: "Select a year to set hours for a semester." }, { status: 400 });
    const courseIds = Array.isArray(body.courseIds) ? Array.from(new Set(body.courseIds.map(String))) : null;
    if (courseIds && year === null) return NextResponse.json({ error: "Select a year to set hours for departments." }, { status: 400 });
    if (courseIds && courseIds.length === 0) return NextResponse.json({ error: "Select at least one department." }, { status: 400 });
    if (year === null && body.periods === null) return NextResponse.json({ error: "Enter the after-college periods." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [saved, timingSnap] = await Promise.all([ref(session.collegeId).get(), college.collection("courseYearTimings").get()]);
    const current = (saved.data() ?? {}) as AfterCollegeSettings;
    const timings = timingSnap.docs.map((d) => ({ ref: d.ref, data: d.data() as CourseYearTiming }));
    if (timings.length === 0) return NextResponse.json({ error: "Set the college timings before adding after-college periods." }, { status: 409 });

    const byYear = mapOf(current.byYear);
    const byCourseYear = mapOf(current.byCourseYear);
    const bySemester = mapOf(current.bySemester);
    const byCourseYearSemester = mapOf(current.byCourseYearSemester);
    let defaults = timesOnly(current.periods);
    // The course-years this save changes, and the latest the college day ends among them.
    let scope: typeof timings;
    const ofYear = (t: (typeof timings)[number]) => Number(t.data.year) === year;
    const keyOf = (t: (typeof timings)[number]) => courseYearKey(t.data.courseId, Number(t.data.year));
    if (year === null) {
      scope = timings.filter((t) => !byYear[String(t.data.year)] && !byCourseYear[keyOf(t)]);
    } else {
      scope = timings.filter((t) => ofYear(t) && (!courseIds || courseIds.includes(t.data.courseId)));
      if (scope.length === 0) return NextResponse.json({ error: courseIds ? "No timings are set for those departments in that year yet." : "No timings are set for that year yet." }, { status: 409 });
    }
    // The checks use the latest the college day ends among the course-years this save changes.
    const latestEnd = scope.map((t) => t.data.collegeEndTime ?? "").sort().at(-1) ?? "";
    const dropOwn = () => { for (const t of timings.filter(ofYear)) delete byCourseYear[keyOf(t)]; };
    const semKeyOf = (t: (typeof timings)[number]) => courseYearSemesterKey(t.data.courseId, Number(t.data.year), semester!);
    if (semester !== null && year !== null) {
      // One semester's own hours: the year's (every department; any department's own for that semester dropped) or the named departments'.
      if (body.periods === null) {
        if (courseIds) for (const t of scope) delete byCourseYearSemester[semKeyOf(t)];
        else { delete bySemester[yearSemesterKey(year, semester)]; for (const t of timings.filter(ofYear)) delete byCourseYearSemester[semKeyOf(t)]; scope = timings.filter(ofYear); }
      } else {
        const checked = cleanAfterTimes(body.periods, latestEnd);
        if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
        if (courseIds) for (const t of scope) byCourseYearSemester[semKeyOf(t)] = checked.times;
        else { bySemester[yearSemesterKey(year, semester)] = checked.times; for (const t of timings.filter(ofYear)) delete byCourseYearSemester[semKeyOf(t)]; }
      }
    } else if (body.periods === null) {
      if (courseIds) for (const t of scope) delete byCourseYear[keyOf(t)];
      else { delete byYear[String(year)]; dropOwn(); scope = timings.filter(ofYear); }
    } else {
      const checked = cleanAfterTimes(body.periods, latestEnd);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      if (year === null) defaults = checked.times;
      else if (courseIds) for (const t of scope) byCourseYear[keyOf(t)] = checked.times;
      else { byYear[String(year)] = checked.times; dropOwn(); }
    }
    const next: AfterCollegeSettings = { periods: defaults, byYear, byCourseYear, bySemester, byCourseYearSemester };

    // A year dropping back to the college default can't start before that year's own day ends.
    const writer = new ChunkedBatch(db);
    for (const t of scope) {
      const lists = afterPeriodsFor(next, Number(t.data.year), t.data.courseId, t.data);
      const before = { afterPeriods: t.data.afterPeriods ?? [], afterPeriodsBySemester: t.data.afterPeriodsBySemester ?? {} };
      if (JSON.stringify(before) === JSON.stringify(lists)) continue;
      const after = allAfterPeriods(lists);
      const dayEnd = t.data.collegeEndTime ?? "";
      if (dayEnd && after.some((p) => p.startTime < dayEnd)) {
        return NextResponse.json({ error: `After-college periods start at or after ${dayEnd}, when the college day ends for Year ${t.data.year}.` }, { status: 400 });
      }
      const gone = [...new Set(allAfterPeriods(t.data).map((p: PeriodTiming) => p.period))].filter((n: number) => !after.some((p) => p.period === n));
      for (const periodNumber of gone) {
        const used = await college.collection("timetableSlots")
          .where("courseId", "==", t.data.courseId).where("year", "==", Number(t.data.year)).where("periodNumber", "==", periodNumber).limit(1).get();
        if (!used.empty) return NextResponse.json({ error: `Period ${periodNumber} has classes placed in it for Year ${t.data.year}. Remove those periods from the classes first.` }, { status: 409 });
      }
      writer.update(t.ref, lists);
    }
    writer.set(ref(session.collegeId), { ...viewOf(next), updatedBy: session.uid, updatedAt: new Date() });
    await writer.commit();
    await writeAuditLogSafe(db, session.collegeId, {
      action: "AFTER_COLLEGE_PERIODS_SET", performedBy: session.uid, performedByName: session.email || session.role, targetId: "afterCollegePeriods",
      details: {
        scope: (year === null ? "College default" : courseIds ? `Year ${year}, ${scope.length} department(s)` : `Year ${year}`) + (semester !== null ? `, Semester ${semester}` : ""),
        periods: body.periods === null ? "Back to the default" : (
          year === null ? defaults
            : semester !== null ? (courseIds ? byCourseYearSemester[semKeyOf(scope[0])] : bySemester[yearSemesterKey(year, semester)])
            : courseIds ? byCourseYear[keyOf(scope[0])] : byYear[String(year)]
        ).map((p) => `${p.startTime}-${p.endTime}`),
      },
    });
    return NextResponse.json(viewOf(next));
  } catch (err) {
    return failed(err, "[after-college-periods PUT]");
  }
}
