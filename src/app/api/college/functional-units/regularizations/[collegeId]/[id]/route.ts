export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { actOnUnitRegularization } from "@/lib/functionalUnits/regularizations";

// The unit head decides / returns a member's attendance day - in the member's college.
// POST { action: DECIDE, decision: { outcome, leaveTypeCode?, half?, checkIn?, checkOut?, remarks }, version? } | { action: RETURN, remarks }
export async function POST(request: Request, { params }: { params: Promise<{ collegeId: string; id: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    const { collegeId, id } = await params;
    const regularization = await actOnUnitRegularization(db, actor, collegeId, id, await readJson(request));
    return NextResponse.json(regularization ? { regularization } : { ok: true });
  } catch (err) {
    return failure(err, "college/functional-units/regularizations/[collegeId]/[id] POST");
  }
}
