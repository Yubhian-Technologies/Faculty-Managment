export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { OTHER_GRANTS_COL, canGrantFor, grantUses, loadGrant } from "@/lib/leave/otherGrants";
import { leaveRouteError } from "@/lib/leave/otherGrantRoute";

// DELETE - withdraw a leave type that has not been applied for. The record is kept.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const { id } = await params;
    const db = getAdminDb();
    const grant = await loadGrant(db, session.collegeId, id);
    if (!grant) return NextResponse.json({ error: "Leave type not found. It may have been deleted." }, { status: 404 });
    if (!(await canGrantFor(db, session.collegeId, session, grant.uid))) {
      return NextResponse.json({ error: "You can only change leave types of people in your own department." }, { status: 403 });
    }
    if ((await grantUses(db, session.collegeId, [id])).has(id)) {
      return NextResponse.json({ error: "Leave has already been applied for under this. Decide that request instead." }, { status: 409 });
    }
    await OTHER_GRANTS_COL(session.collegeId, db).doc(id).update({ status: "WITHDRAWN" });
    const name = (await resolveUserName(db, session.collegeId, session.uid)) || session.email || session.role;
    await writeAuditLogSafe(db, session.collegeId, { action: "OTHER_LEAVE_WITHDRAWN", performedBy: session.uid, performedByName: name, targetId: id, details: { uid: grant.uid, category: grant.category } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return leaveRouteError(err, "leave/other-grants DELETE");
  }
}
