export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { AVAILABLE_FACULTY_STATUSES } from "@/types";

// Minimal, broadly-readable faculty-by-department lookup - purely for
// populating a picker (e.g. the FDP/Workshop "co-conducting faculty" picker
// on the Mentorship module). Deliberately separate from GET /api/college/faculty,
// which is scoped much more strictly for its real purpose (rostering/
// assignment - a PANEL_MEMBER there gets 403'd for any department but their
// own). This route only ever returns {id, name, department, designation} -
// no PII, no salary/personal fields - to any same-college member, since a
// faculty picking co-conductors may legitimately need someone from a
// different department entirely.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "PANEL_MEMBER", "COLLEGE_STAFF", "ACADEMICS"
    );
    const { searchParams } = new URL(request.url);
    const departmentId = searchParams.get("departmentId");
    const wholeCollege = searchParams.get("scope") === "college";
    if (!departmentId && !wholeCollege) {
      return NextResponse.json({ error: "Select a department." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Whole-college list for a search box (name / Employee ID / department): one read of the available faculty,
    // filtered in the browser. Same fields as below plus the Employee ID; ordered by department, then name.
    if (!departmentId) {
      const all = await collegeRef.collection("facultyMembers").where("status", "in", AVAILABLE_FACULTY_STATUSES).get();
      const faculty = all.docs
        .map((d) => {
          const data = d.data() as { legalName?: string; honorific?: string; employeeId?: string; department?: string; designation?: string };
          return {
            id: d.id,
            name: facultyDisplayName(data),
            employeeId: data.employeeId ?? "",
            department: data.department ?? "",
            designation: data.designation ?? "",
          };
        })
        .filter((f) => f.name)
        .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
      return NextResponse.json({ faculty });
    }

    const deptSnap = await collegeRef.collection("departments").doc(departmentId).get();
    if (!deptSnap.exists) {
      return NextResponse.json({ faculty: [] });
    }
    const departmentName = (deptSnap.data() as { name?: string }).name ?? "";

    // Co-conducting faculty must be available for work, same as any other
    // "pick a faculty member to do something" flow - a Resigned/Retired
    // person shouldn't be nameable on a brand new training entry.
    const facultySnap = await collegeRef
      .collection("facultyMembers")
      .where("department", "==", departmentName)
      .where("status", "in", AVAILABLE_FACULTY_STATUSES)
      .get();

    const faculty = facultySnap.docs
      .map((d) => {
        const data = d.data() as { legalName?: string; honorific?: string; employeeId?: string; department?: string; designation?: string; status?: string };
        return {
          id: d.id,
          name: facultyDisplayName(data),
          employeeId: data.employeeId ?? "",
          department: data.department ?? departmentName,
          designation: data.designation ?? "",
          status: data.status ?? "",
        };
      })
      .filter((f) => f.name)
      .sort((a, b) => a.name.localeCompare(b.name));

    // The department's arranged faculty order (Arrange Order on the HOD / Principal Staff Profiles page).
    return NextResponse.json({ faculty: await arrangeFacultyRows(db, session.collegeId, faculty, (f) => ({ department: f.department, facultyId: f.id })) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty/lookup GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
