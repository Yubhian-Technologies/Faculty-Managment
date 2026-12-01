export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import type { FacultyArchive, SemesterArchive } from "@/lib/college/semesterArchive";

// A faculty member's past semesters (read-only; lib/college/semesterArchive.ts): their timetable and teaching
// assignments of each semester whose class work has ended, as they stood.
// GET              -> the caller's own (any faculty login)
// GET ?facultyId=  -> that faculty member's: the HOD of their department (own / sub-departments), Principal / VP
//                     / Super Admin; anyone else only their own.

const ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_STAFF", "EXAM_CELL", "ACADEMICS", "COLLEGE_OFFICE"];

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const asked = new URL(request.url).searchParams.get("facultyId");
    const own = await resolveFacultyMemberId(db, session.collegeId, session.uid);
    const facultyId = asked || own;
    if (!facultyId) return NextResponse.json({ error: "Your faculty record was not found. Contact the College Office." }, { status: 404 });

    const member = await college.collection("facultyMembers").doc(facultyId).get();
    if (!member.exists) return NextResponse.json({ error: "Faculty member not found. It may have been deleted." }, { status: 404 });
    if (facultyId !== own) {
      const roles = [session.role, ...(session.roles ?? [])];
      let allowed = roles.some((r) => ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(r));
      if (!allowed && roles.includes("HOD")) {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        allowed = facultyManageableDepartmentNames(scope).includes(String(member.get("department") ?? ""));
      }
      if (!allowed) return NextResponse.json({ error: "You can only view your own past semesters." }, { status: 403 });
    }

    const summaries = (await college.collection("semesterArchives").where("facultyIds", "array-contains", facultyId).get()).docs;
    const copies = summaries.length ? await db.getAll(...summaries.map((d) => d.ref.collection("faculty").doc(facultyId))) : [];
    const semesters = summaries
      .map((d, i) => {
        const a = d.data() as Omit<SemesterArchive, "id">;
        const f = copies[i]?.data() as FacultyArchive | undefined;
        return {
          id: d.id, courseId: a.courseId, courseName: a.courseName, year: a.year, semester: a.semester, academicYear: a.academicYear,
          start: a.start, classWorkStart: a.classWorkStart, classWorkEnd: a.classWorkEnd, end: a.end, timing: a.timing ?? { periods: [], breaksAfter: [] },
          assignments: f?.assignments ?? [], slots: f?.slots ?? [],
        };
      })
      .sort((x, y) => y.classWorkEnd.localeCompare(x.classWorkEnd) || x.year - y.year);
    return NextResponse.json({
      faculty: { id: facultyId, name: facultyDisplayName(member.data() as { legalName?: string; honorific?: string }), department: String(member.get("department") ?? "") },
      semesters,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/semester-archives/faculty GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
