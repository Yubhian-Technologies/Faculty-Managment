export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { cancelCellEvent, decideCellEvent, getCellEvent } from "@/lib/cells/service";

type Ctx = { params: Promise<{ id: string }> };

// One event, visible to whoever raised it, the cell's Faculty Head, the department's HOD and the Principal / Vice Principal.
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json({ request: await getCellEvent(db, await actingUser(db, session), id) });
  } catch (err) {
    return failure(err, "college/cells/events/[id] GET");
  }
}

// APPROVE / REJECT (the stage it waits at; a reason is required to reject) and CANCEL (whoever raised it, while pending).
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { action?: string; remark?: string };
    const user = await actingUser(db, session);
    const remark = typeof body.remark === "string" ? body.remark.slice(0, 500) : undefined;
    switch (body.action) {
      case "APPROVE": return NextResponse.json({ request: await decideCellEvent(db, user, id, "APPROVE", remark) });
      case "REJECT": return NextResponse.json({ request: await decideCellEvent(db, user, id, "REJECT", remark) });
      case "CANCEL": return NextResponse.json({ request: await cancelCellEvent(db, user, id, remark) });
      default: throw new ApprovalError("INVALID", "Unknown action", 400);
    }
  } catch (err) {
    return failure(err, "college/cells/events/[id] PATCH");
  }
}
