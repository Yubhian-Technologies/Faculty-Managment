export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { LAB_WRITE_ROLES, guardErrorResponse, pickablePeopleDepartments, serverErrorResponse } from "@/lib/labs/labAccess";
import { listPeople } from "@/lib/labs/labStore";
import { getDepartmentTreeNames } from "@/lib/departments/scope";

// Who can hold a lab role: active Faculty and Supporting Staff of the departments the caller manages. Only used by
// the lab form's pickers, so it is the HOD's / Principal's; it reads three fields per person, never whole records.
//
// GET /api/college/labs/people?department=X  -> people of X and its sub-departments (X must be one the caller manages)
//     (no department)                         -> everyone the caller may pick from
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES);
    const db = getAdminDb();
    const department = new URL(request.url).searchParams.get("department")?.trim() ?? "";
    const grant = await pickablePeopleDepartments(db, session);

    let departments: string[];
    if (department) {
      if (!grant.all && !grant.departments.includes(department)) {
        return NextResponse.json({ error: "That department is not yours to manage." }, { status: 403 });
      }
      // The department plus its true sub-departments (a sub-department's faculty often run the parent's labs).
      departments = await getDepartmentTreeNames(db, session.collegeId, department);
      if (!grant.all) departments = departments.filter((d) => grant.departments.includes(d));
    } else if (grant.all) {
      return NextResponse.json({ error: "Select a department." }, { status: 400 });
    } else {
      departments = grant.departments;
    }
    return NextResponse.json({ people: await listPeople(db, session.collegeId, departments) });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs/people GET]", err);
    return serverErrorResponse();
  }
}
