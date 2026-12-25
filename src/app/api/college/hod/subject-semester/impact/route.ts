export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope, canHodEditDepartmentId } from "@/lib/departments/scope";
import { subjectErrorResponse } from "@/lib/subjects/http";
import { loadSubjectImpact } from "@/lib/subjects/hodSubjectImpact";

// What removing one subject from the HOD's department semester would touch: teaching assignments, timetable
// periods, attendance, marks, and the subject-level records that stay. Read only.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const { searchParams } = new URL(request.url);
    const subjectId = searchParams.get("subjectId") ?? "";
    const departmentId = searchParams.get("departmentId") ?? "";
    const semester = Number(searchParams.get("semester"));
    if (!subjectId || !departmentId || !Number.isInteger(semester) || semester < 1) {
      return NextResponse.json({ error: "Select a subject, department and semester." }, { status: 400 });
    }
    const db = getAdminDb();
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    if (!canHodEditDepartmentId(scope, departmentId)) {
      return NextResponse.json({ error: "This department is not yours or one of your sub-departments." }, { status: 403 });
    }
    const impact = await loadSubjectImpact(db, session.collegeId, subjectId, departmentId, semester);
    if (!impact) return NextResponse.json({ error: "Subject not found in this semester. It may have been removed." }, { status: 404 });
    return NextResponse.json({ impact });
  } catch (err) {
    return subjectErrorResponse(err, "[hod/subject-semester/impact GET]");
  }
}
