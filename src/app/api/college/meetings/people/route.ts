export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure, hodDepartment } from "@/lib/meetings/http";
import { listDepartmentFaculty } from "@/lib/meetings/server";

// GET /api/college/meetings/people?departmentId= (HOD) -> { department: {id,name}, people: {uid,name}[] }
// The active faculty of the HOD's department who have a login: the picker for the coordinator and participants.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();
    const dept = await hodDepartment(db, session.collegeId, session.uid, new URL(request.url).searchParams.get("departmentId"));
    return NextResponse.json({ department: dept, people: await listDepartmentFaculty(db, session.collegeId, dept.name) });
  } catch (err) {
    return failure("meetings/people GET", err);
  }
}
