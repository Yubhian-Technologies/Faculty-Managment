export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { loadStrengthStudents } from "@/lib/students/strength/load";

/** Drilldown for Section-wise Student Strength cells (including "No section" buckets). */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const sp = new URL(request.url).searchParams;
    const db = getAdminDb();

    const hodScope = session.role === "HOD" ? await getHodDepartmentScope(db, session.collegeId, session.uid) : undefined;
    const yearRaw = sp.get("year");
    const yearNum = yearRaw !== null && yearRaw !== "" ? Number(yearRaw) : undefined;
    const sectionParams = sp.getAll("section").filter(Boolean);

    const students = await loadStrengthStudents(
      db,
      session.collegeId,
      {
        program: sp.has("program") ? sp.get("program") ?? "" : undefined,
        branch: sp.has("branch") ? sp.get("branch") ?? "" : undefined,
        year: yearNum !== undefined && Number.isFinite(yearNum) ? yearNum : undefined,
        unplaced: sp.get("unplaced") === "1",
        sectionNames: sectionParams.length > 0 ? sectionParams : undefined,
        status: sp.get("status") || "ENROLLED",
        batch: sp.has("batch") ? sp.get("batch") ?? "" : undefined,
      },
      { hodScope },
    );

    return NextResponse.json({ students }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-strength/students GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
