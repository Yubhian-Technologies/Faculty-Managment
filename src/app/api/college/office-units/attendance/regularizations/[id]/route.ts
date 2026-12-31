export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { actOnOfficeRegularization } from "@/lib/officeUnits/attendance";
import { failure, headOf, HEAD_ROLES } from "@/lib/officeUnits/attendanceHttp";

// The unit head decides / returns one day.
// POST { action: DECIDE, decision: { outcome, leaveTypeCode?, half?, checkIn?, checkOut?, remarks }, version? } | { action: RETURN, remarks }
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db, head } = await headOf(await requireCollegeMember(...HEAD_ROLES));
    const { id } = await params;
    return NextResponse.json(await actOnOfficeRegularization(db, head, id, (await readJsonBody(request)) as Record<string, unknown>));
  } catch (err) {
    return failure(err, "college/office-units/attendance/regularizations/[id] POST");
  }
}
