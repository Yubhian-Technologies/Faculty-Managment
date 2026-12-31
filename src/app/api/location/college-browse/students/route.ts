export const dynamic = "force-dynamic";

import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { visibleRecord } from "@/lib/students/visibilityServer";

// Read-only student lookup within one department of a college outside the
// caller's own tenant - same shape/reasoning as the sibling faculty/ route.
export async function GET(request: Request) {
  try {
    const session = await requireRole("SUPER_ADMIN", "ADMINISTRATION");
    const { searchParams } = new URL(request.url);
    const collegeId = searchParams.get("collegeId");
    const department = searchParams.get("department");
    if (!collegeId || !department) {
      return NextResponse.json({ error: "collegeId and department required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeSnap = await db.collection("colleges").doc(collegeId).get();
    if (!collegeSnap.exists) {
      return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    }
    const college = collegeSnap.data() as { locationId?: string };
    if (session.role === "ADMINISTRATION" && college.locationId !== session.locationId) {
      return NextResponse.json({ error: "This college isn't in your location" }, { status: 403 });
    }

    const snap = await db.collection("colleges").doc(collegeId).collection("students")
      .where("department", "==", department).get();
    const students = snap.docs.map((d) => {
      const data = d.data() as { name?: string; rollNumber?: string; year?: number; section?: string; status?: string; email?: string };
      return {
        id: d.id,
        name: data.name ?? "",
        rollNumber: data.rollNumber ?? "",
        year: data.year ?? null,
        section: data.section ?? "",
        status: data.status ?? "",
        email: data.email ?? "",
      };
    });
    students.sort(compareStudentsBySectionThenRoll);

    // Student Data Visibility (the student's own college decides; only the email can be hidden here).
    const shown = await Promise.all(students.map((s) => visibleRecord(db, collegeId, session.role, s)));
    return NextResponse.json({ students: shown });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/college-browse/students GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
