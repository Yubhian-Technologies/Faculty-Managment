export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { correctOfficeAttendance, unitDay, unitStaffMonth } from "@/lib/officeUnits/attendance";
import { failure, headOf, HEAD_ROLES } from "@/lib/officeUnits/attendanceHttp";

// The unit head's attendance of their own unit's staff. GET ?date=YYYY-MM-DD (one day) or ?month=YYYY-MM (the month);
// POST { uid, date, checkIn?, checkOut?, reason } = Correct Attendance.
export async function GET(request: Request) {
  try {
    const { db, head } = await headOf(await requireCollegeMember(...HEAD_ROLES));
    const params = new URL(request.url).searchParams;
    const month = params.get("month");
    return NextResponse.json(month ? await unitStaffMonth(db, head, month) : await unitDay(db, head, params.get("date") ?? ""));
  } catch (err) {
    return failure(err, "college/office-units/attendance GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, head } = await headOf(await requireCollegeMember(...HEAD_ROLES));
    return NextResponse.json(await correctOfficeAttendance(db, head, (await readJsonBody(request)) as Record<string, unknown>));
  } catch (err) {
    return failure(err, "college/office-units/attendance POST");
  }
}
