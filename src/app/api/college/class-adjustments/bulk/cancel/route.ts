export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cancelBatch } from "@/lib/classAdjustments/bulk";
import { AdjustmentError } from "@/lib/classAdjustments/server";
import { callerOf, errorResponse } from "@/lib/classAdjustments/routeHelpers";

// POST { batchId, reason? } - cancels every open adjustment of one bulk arrangement. A period with attendance already
// taken under it, or outside the HOD's departments, stays and is listed in `skipped`.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const body = (await readJsonBody(request)) as { batchId?: unknown; reason?: unknown };
    const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
    if (!batchId) throw new AdjustmentError("Select the adjustments to cancel.");
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    if (!caller.hodDepartments.length && !caller.inchargeSectionIds.length) throw new AdjustmentError("Only an HOD or a class in-charge can cancel a group of adjustments.", 403);
    const result = await cancelBatch(db, session.collegeId, caller, batchId, typeof body.reason === "string" ? body.reason : undefined);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err, "class-adjustments/bulk/cancel POST");
  }
}
