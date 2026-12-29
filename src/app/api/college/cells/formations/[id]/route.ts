export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { cancelFormation, decideFormation } from "@/lib/cells/service";

type Ctx = { params: Promise<{ id: string }> };

// APPROVE / REJECT (the HOD, then the Principal / Vice Principal; a reason is required to reject) and CANCEL (the faculty member,
// while it is pending). Who may do what is decided by the approvals engine and the cell formation kind.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { action?: string; remark?: string };
    const user = await actingUser(db, session);
    const remark = typeof body.remark === "string" ? body.remark.slice(0, 500) : undefined;
    switch (body.action) {
      case "APPROVE": return NextResponse.json({ request: await decideFormation(db, user, id, "APPROVE", remark) });
      case "REJECT": return NextResponse.json({ request: await decideFormation(db, user, id, "REJECT", remark) });
      case "CANCEL": return NextResponse.json({ request: await cancelFormation(db, user, id, remark) });
      default: throw new ApprovalError("INVALID", "Unknown action", 400);
    }
  } catch (err) {
    return failure(err, "college/cells/formations/[id] PATCH");
  }
}
