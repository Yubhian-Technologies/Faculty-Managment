export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { applyBulk, assertCanArrangeFor, cleanItems } from "@/lib/classAdjustments/bulk";
import { todayIST } from "@/lib/classAdjustments/server";
import { callerOf, errorResponse } from "@/lib/classAdjustments/routeHelpers";

// POST { facultyId, items: [{ date, slotId, toFacultyId, toAssignmentId }], reason?, batchId? }
//   An HOD (or the class in-charge, for their class) arranges a faculty member's periods over a day, a week or any range (up to 60 periods a call; send the
//   same `batchId` back to add more to one group). Each period is a normal adjustment, in force at once, checked by
//   the same rules as a single one. A refused period is listed in `failed`; the others are still arranged.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const body = (await readJsonBody(request)) as { facultyId?: unknown; items?: unknown; reason?: unknown; batchId?: unknown };
    const db = getAdminDb();
    const caller = await callerOf(db, session);
    const facultyId = typeof body.facultyId === "string" ? body.facultyId.trim() : "";
    await assertCanArrangeFor(db, session.collegeId, caller, facultyId);
    const items = cleanItems(body.items, todayIST());
    const batchId = typeof body.batchId === "string" && /^[A-Za-z0-9]{10,40}$/.test(body.batchId) ? body.batchId : undefined;
    const result = await applyBulk(db, session.collegeId, caller, facultyId, items, body.reason, batchId);
    return NextResponse.json(result, { status: result.created.length ? 201 : 200 });
  } catch (err) {
    return errorResponse(err, "class-adjustments/bulk POST");
  }
}
