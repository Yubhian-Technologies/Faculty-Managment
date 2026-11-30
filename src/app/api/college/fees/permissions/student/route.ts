export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { findAccounts, requirePermissionStaff } from "@/lib/fees/permissionServer";

// GET ?q= (Regd. No start, or Student Mobile No) -> the fee accounts the caller may give a permission on, each with
// its instalments, overdue, a suggested amount and the current permission.
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const staff = await requirePermissionStaff(db);
    const q = new URL(request.url).searchParams.get("q") ?? "";
    return NextResponse.json({ rows: await findAccounts(db, staff, q) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/permissions/student GET]");
  }
}
