export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { listStudentAccounts, requirePermissionStaff } from "@/lib/fees/permissionServer";

// GET ?academicYear= -> the caller's students with a fee account that year (HOD: their departments; College Office /
// Principal / VP: the college), each with balance, overdue, instalments and the current permission.
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const staff = await requirePermissionStaff(db);
    return NextResponse.json(await listStudentAccounts(db, staff, new URL(request.url).searchParams.get("academicYear")));
  } catch (err) {
    return paymentErrorResponse(err, "[college/fees/permissions/students GET]");
  }
}
