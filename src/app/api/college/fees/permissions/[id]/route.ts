export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { describeParts, requirePermissionStaff, updatePermission } from "@/lib/fees/permissionServer";
import { reasonLabel } from "@/lib/fees/permission";

// PATCH {action: "CHANGE", rev, kind, parts, reason, reasonText?} | {action: "CANCEL", rev, reason}
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = getAdminDb();
    const staff = await requirePermissionStaff(db);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const p = await updatePermission(db, staff, id, body);
    const cancelled = p.closed?.kind === "CANCELLED";
    await writeAuditLogSafe(db, staff.collegeId, {
      action: cancelled ? "FEE_PERMISSION_CANCELLED" : "FEE_PERMISSION_CHANGED", performedBy: staff.uid, performedByName: staff.byName, targetId: p.id,
      details: { rollNumber: p.rollNumber, academicYear: p.academicYear, parts: p.parts, reason: cancelled ? p.closed?.reason : reasonLabel(p.reason, p.reasonText), role: staff.roleName },
    });
    if (p.studentUid) {
      await notify(db, staff.collegeId, p.studentUid, "GENERAL",
        cancelled ? "Fee Payment Permission Cancelled" : "Fee Payment Permission Changed",
        cancelled ? `Your fee payment permission for ${p.academicYear} was cancelled by ${staff.byName} (${staff.roleName}). Reason: ${p.closed?.reason}.`
          : `Your fee payment permission for ${p.academicYear} is now: ${describeParts(p)}. Changed by ${staff.byName} (${staff.roleName}).`,
        "/student/fees").catch(() => undefined);
    }
    return NextResponse.json({ permission: p });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/permissions/[id] PATCH]");
  }
}
