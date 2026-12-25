export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, authenticate, failure, pageOptions } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";
import { representedSectionOf } from "@/lib/studentPermissions/directory";
import { listSectionApprovedPage, maySeeSection } from "@/lib/studentPermissions/queries";
import { loadStudentByUid } from "@/lib/students/loadStudents";

// GET /api/college/student-permissions/section-approved?department=...&section=...&year=...
// Retrieves approved student permission records for a section (for Class Representatives and Section views).
export async function GET(request: Request) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE);
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const url = new URL(request.url);
    const opts = pageOptions(url);

    // A student sees only their OWN section's feed, and only as a Class Representative - never another section via the query string.
    let department = url.searchParams.get("department");
    let section = url.searchParams.get("section");
    let year = Number(url.searchParams.get("year"));
    if (session.role === "STUDENT") {
      const student = await loadStudentByUid(db, user.collegeId, user.uid);
      if (!student) throw new ApprovalError("NOT_FOUND", "Student record not found", 404);
      const sec = await representedSectionOf(db, user.collegeId, student);
      if (!sec) throw new ApprovalError("FORBIDDEN", "Only a Class Representative can view the section feed", 403);
      department = sec.department; section = sec.name; year = sec.year;
    } else if (!department || !section || !year) {
      throw new ApprovalError("INVALID", "Missing department, section, or year parameter", 400);
    }

    // Anyone but the Class Representative of that very section must teach it, be its incharge, or head its department.
    if (session.role !== "STUDENT" && !(await maySeeSection(db, user, department, section, year))) {
      throw new ApprovalError("FORBIDDEN", "You can only view the sections you teach or head.", 403);
    }

    const page = await listSectionApprovedPage(db, user, department, section, year, opts);
    return NextResponse.json({ requests: page.items, nextBefore: page.nextBefore, sectionInfo: { department, section, year } });
  } catch (err) {
    return failure(err, "college/student-permissions/section-approved GET");
  }
}
