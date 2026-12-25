export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { decideRegularization, loadLeaveChoices, returnRegularization, withdrawRegularization } from "@/lib/attendance/regularizationServer";
import { REGULARIZATION_ROLES, regularizationErrorResponse, regularizationViewer } from "../http";

// POST { action: DECIDE, decision: { outcome: PRESENT | HALF_DAY | LEAVE | LOP, leaveTypeCode?, half?, checkIn?, checkOut?, remarks }, version? }
//   - the approver decides (also a pending day nobody sent anything for: the id is `${uid}_${YYYY-MM-DD}`);
// POST { action: RETURN, remarks } - back to the person; POST { action: WITHDRAW } - the person, while waiting.
// GET = the leave types a decision may use.
export async function GET() {
  try {
    const db = getAdminDb();
    const session = await requireCollegeMember(...REGULARIZATION_ROLES);
    return NextResponse.json({ leaveTypes: await loadLeaveChoices(db, session.collegeId) });
  } catch (err) {
    return regularizationErrorResponse(err, "college/attendance/regularizations/[id] GET");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = getAdminDb();
    const { session, viewer } = await regularizationViewer(db, await requireCollegeMember(...REGULARIZATION_ROLES));
    const body = (await readJsonBody(request)) as { action?: string; decision?: unknown; remarks?: unknown; version?: unknown };
    if (!/^[^/]+_\d{4}-\d{2}-\d{2}$/.test(id)) return NextResponse.json({ error: "Request not found. It may have been deleted." }, { status: 404 });
    switch (body.action) {
      case "DECIDE":
        return NextResponse.json({ regularization: await decideRegularization(db, session.collegeId, viewer, { id, decision: body.decision, version: body.version }) });
      case "RETURN":
        await returnRegularization(db, session.collegeId, viewer, id, typeof body.remarks === "string" ? body.remarks : "");
        return NextResponse.json({ ok: true });
      case "WITHDRAW":
        await withdrawRegularization(db, session.collegeId, session.uid, id);
        return NextResponse.json({ ok: true });
      default:
        return NextResponse.json({ error: "Choose an action." }, { status: 400 });
    }
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    return regularizationErrorResponse(err, "college/attendance/regularizations/[id] POST");
  }
}
