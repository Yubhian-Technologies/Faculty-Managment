export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { periodsOfTiming, cleanAfterPeriods } from "@/lib/timetable/afterCollege";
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

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE", "HOD");
    const periods = ((await ref(session.collegeId).get()).data()?.periods ?? []) as PeriodTiming[];
    return NextResponse.json({ periods });
  } catch (err) {
    return failed(err, "[after-college-periods GET]");
  }
}

// { periods: [{ period?, startTime, endTime }] } - the whole list. Saved for the college and onto every course-year.
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { periods?: unknown };
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [saved, timingSnap] = await Promise.all([ref(session.collegeId).get(), college.collection("courseYearTimings").get()]);
    const existing = (saved.data()?.periods ?? []) as PeriodTiming[];
    const timings = timingSnap.docs.map((d) => d.data() as CourseYearTiming);
    if (timings.length === 0) return NextResponse.json({ error: "Set the college timings before adding after-college periods." }, { status: 409 });

    const checked = cleanAfterPeriods(body.periods, existing, {
      maxPeriods: Math.max(...timings.map((t) => Math.max(Number(t.numberOfPeriods) || 0, ...periodsOfTiming({ ...t, afterPeriods: [] }).map((p) => p.period)))),
      latestEnd: timings.map((t) => t.collegeEndTime ?? "").sort().at(-1) ?? "",
    });
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

    const gone = existing.map((p) => p.period).filter((n) => !checked.periods.some((p) => p.period === n));
    for (const periodNumber of gone) {
      const used = await college.collection("timetableSlots").where("periodNumber", "==", periodNumber).limit(1).get();
      if (!used.empty) return NextResponse.json({ error: `Period ${periodNumber} has classes placed in it. Remove those periods from the classes first.` }, { status: 409 });
    }

    const writer = new ChunkedBatch(db);
    writer.set(ref(session.collegeId), { periods: checked.periods, updatedBy: session.uid, updatedAt: new Date() });
    for (const d of timingSnap.docs) writer.update(d.ref, { afterPeriods: checked.periods });
    await writer.commit();
    await writeAuditLogSafe(db, session.collegeId, {
      action: "AFTER_COLLEGE_PERIODS_SET", performedBy: session.uid, performedByName: session.email || session.role, targetId: "afterCollegePeriods",
      details: { periods: checked.periods.map((p) => `Period ${p.period}: ${p.startTime}-${p.endTime}`) },
    });
    return NextResponse.json({ periods: checked.periods });
  } catch (err) {
    return failed(err, "[after-college-periods PUT]");
  }
}
