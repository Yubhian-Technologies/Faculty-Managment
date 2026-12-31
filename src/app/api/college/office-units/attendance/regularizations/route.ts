export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { officeRegularizationInbox } from "@/lib/officeUnits/attendance";
import { failure, headOf, HEAD_ROLES } from "@/lib/officeUnits/attendanceHttp";

// The unit staff's missed check-in / check-out days waiting for the unit head, with the college's leave types.
export async function GET() {
  try {
    const { db, head } = await headOf(await requireCollegeMember(...HEAD_ROLES));
    return NextResponse.json(await officeRegularizationInbox(db, head));
  } catch (err) {
    return failure(err, "college/office-units/attendance/regularizations GET");
  }
}
