export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { listReportClasses, loadClassReport } from "@/lib/midMarks/sectionReportServer";

// A section's FROZEN Mid marks, one column per subject (lib/midMarks/sectionReport.ts) - for the HOD (their
// departments), a class in-charge (their sections), Principal / VP / Exam Cell (every section).
// GET            -> { classes }  the classes (course + year + semester + branch + section + Mid) the caller may open
// GET ?class=key -> { report }   that class's marks (SL NO, Regd. No, Name, a mark per subject; AB = absent)
export async function GET(request: Request) {
  try {
    const session = await requireRole("HOD", "PANEL_MEMBER", "PRINCIPAL", "VICE_PRINCIPAL", "EXAM_CELL", "SUPER_ADMIN");
    if (!session.collegeId) throw new Error("NO_COLLEGE_CONTEXT");
    const db = getAdminDb();
    const viewer = { collegeId: session.collegeId, uid: session.uid, role: session.role };
    const key = new URL(request.url).searchParams.get("class");
    if (!key) return NextResponse.json({ classes: await listReportClasses(db, viewer) });
    const report = await loadClassReport(db, viewer, key);
    if (!report) return NextResponse.json({ error: "Mid marks not found for this class, or it is not one of yours." }, { status: 404 });
    return NextResponse.json({ report });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/mid-marks-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
