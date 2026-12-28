export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure, hodDepartment } from "@/lib/meetings/http";
import { listCollegePeople, listDepartmentFaculty } from "@/lib/meetings/server";

// GET /api/college/meetings/people?departmentId= (HOD) -> { department: {id,name}, people: {uid,name}[] }
//   The active faculty of the HOD's department who have a login: the picker for the coordinator and participants.
// GET /api/college/meetings/people?scope=college (Principal / VP) -> { department: null, people: {uid,name,department,hod}[] }
//   Everyone they can invite to a meeting they call: HODs and faculty of every department.

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("scope") === "college") {
      const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
      return NextResponse.json({ department: null, people: await listCollegePeople(getAdminDb(), session.collegeId) });
    }
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();
    const dept = await hodDepartment(db, session.collegeId, session.uid, url.searchParams.get("departmentId"));
    return NextResponse.json({ department: dept, people: await listDepartmentFaculty(db, session.collegeId, dept.name) });
  } catch (err) {
    return failure("meetings/people GET", err);
  }
}
