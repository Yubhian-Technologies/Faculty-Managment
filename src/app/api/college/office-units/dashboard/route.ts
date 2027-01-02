export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { failure, headOf, HEAD_ROLES } from "@/lib/officeUnits/attendanceHttp";
import { unitDashboard } from "@/lib/officeUnits/dashboard";

// GET ?date=YYYY-MM-DD (today or earlier): the unit head's dashboard - their staff's day and leave around it.
export async function GET(request: Request) {
  try {
    const { db, head } = await headOf(await requireCollegeMember(...HEAD_ROLES));
    return NextResponse.json(await unitDashboard(db, head, new URL(request.url).searchParams.get("date") ?? ""));
  } catch (err) {
    return failure(err, "college/office-units/dashboard GET");
  }
}
