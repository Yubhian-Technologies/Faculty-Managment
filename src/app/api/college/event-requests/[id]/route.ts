export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { requirePaymentsManager } from "@/lib/payments/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, failure, readJson } from "@/lib/eventRequests/http";
import { cancelRequest, decide, deleteRequest, editRequest, getRequest } from "@/lib/eventRequests/service";

type Ctx = { params: Promise<{ id: string }> };

// One request, visible only to the faculty member who raised it, their department's HOD, the Principal / Vice Principal
// and Accounts.
export async function GET(request: Request, { params }: Ctx) {
  try {
    const db = getAdminDb();
    const session = new URL(request.url).searchParams.get("collegeId")
      ? await requirePaymentsManager(db, request)
      : await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    return NextResponse.json({ request: await getRequest(db, await actingUser(db, session), id) });
  } catch (err) {
    return failure(err, "college/event-requests/[id] GET");
  }
}

// APPROVE / REJECT (the approver of the stage it is waiting at; a reason is required to reject) and CANCEL (the faculty
// member, while it is pending). Who may do what is decided by the approvals engine and the external event kind.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const db = getAdminDb();
    const session = new URL(request.url).searchParams.get("collegeId")
      ? await requirePaymentsManager(db, request)
      : await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const body = (await readJson(request)) as { action?: string; remark?: string };
    const user = await actingUser(db, session);
    const remark = typeof body.remark === "string" ? body.remark.slice(0, 500) : undefined;

    switch (body.action) {
      case "APPROVE": return NextResponse.json({ request: await decide(db, user, id, "APPROVE", remark) });
      case "REJECT": return NextResponse.json({ request: await decide(db, user, id, "REJECT", remark) });
      case "CANCEL": return NextResponse.json({ request: await cancelRequest(db, user, id, remark) });
      case "EDIT": return NextResponse.json({ request: await editRequest(db, user, id, body) });
      default: throw new ApprovalError("INVALID", "Unknown action", 400);
    }
  } catch (err) {
    return failure(err, "college/event-requests/[id] PATCH");
  }
}

// The faculty member deletes their own request while nobody has acted on it yet.
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    await deleteRequest(db, await actingUser(db, session), id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/event-requests/[id] DELETE");
  }
}
