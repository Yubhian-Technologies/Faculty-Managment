export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { allDepartmentNames } from "@/lib/departments/yearOwnership";
import { actingUser, failure } from "@/lib/http/collegeRoute";
import { listCells } from "@/lib/cells/service";

// The cells this login can see (the Principal / Vice Principal / HOD: all; a faculty member: the ones they head or coordinate),
// with their coordinators, and the college's departments for the Head's coordinator picker.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    return NextResponse.json({ cells: await listCells(db, user), departments: await allDepartmentNames(db, user.collegeId) });
  } catch (err) {
    return failure(err, "college/cells GET");
  }
}
