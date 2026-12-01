export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { describeParts, grantPermission, listPermissions, requirePermissionStaff } from "@/lib/fees/permissionServer";
import { reasonLabel } from "@/lib/fees/permission";

// Fee payment permissions (lib/fees/permissionServer.ts): HOD (their students), College Office, Principal, VP.
// GET  -> every permission the caller may see, with its state worked out from payments.
// POST {accountId, kind: EXTEND|SPLIT, parts: [{amount, date}], reason, reasonText?} -> in force at once.
export async function GET() {
  try {
    const db = getAdminDb();
    const staff = await requirePermissionStaff(db);
    return NextResponse.json(await listPermissions(db, staff));
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/permissions GET]");
  }
}

export async function POST(request: Request) {
  try {
    const db = getAdminDb();
    const staff = await requirePermissionStaff(db);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const p = await grantPermission(db, staff, body);
    await writeAuditLogSafe(db, staff.collegeId, {
      action: "FEE_PERMISSION_GRANTED", performedBy: staff.uid, performedByName: staff.byName, targetId: p.id,
      details: { rollNumber: p.rollNumber, academicYear: p.academicYear, kind: p.kind, parts: p.parts, reason: reasonLabel(p.reason, p.reasonText), role: staff.roleName },
    });
    if (p.studentUid) {
      await notify(db, staff.collegeId, p.studentUid, "GENERAL", "Fee Payment Permission Given",
        `You may pay your ${p.academicYear} fee: ${describeParts(p)}. Given by ${staff.byName} (${staff.roleName}).`, "/student/fees").catch(() => undefined);
    }
    return NextResponse.json({ permission: p });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/permissions POST]");
  }
}
