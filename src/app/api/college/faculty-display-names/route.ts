export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadDisplayNameDirectory, namesForCaller } from "@/lib/faculty/displayNameDirectory";

// The faculty Display Names a screen or download swaps in for the Full Name (Settings > Website Display Name).
// { names: { [facultyMemberId | loginUid]: "AV VENU GOPAL" } } - only people who filled in BOTH parts, and only when
// the college ticked at least one place (otherwise empty and nothing is read). Display Names are not secret: the
// same values are what a ticked place prints for anyone who can open it. Read-only; a stored name is never changed.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeContext(
      request,
      "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN", "COLLEGE_OFFICE", "PANEL_MEMBER", "ACCOUNTS", "COLLEGE_ACCOUNTS", "FINANCE", "PURCHASE_DEPT",
      "COLLEGE_STAFF", "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "PLACEMENT_DEPT", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "STUDENT",
      "CLASS_LEADER"
    );
    // The shared directory (who has which display name, kept 10 minutes for every server instance); the caller's own
    // mapping is worked out per request from it, so the answer is the same as when it read the faculty each time.
    const dir = await loadDisplayNameDirectory(getAdminDb(), session.collegeId);
    if (!dir.on) return NextResponse.json({ names: {} });
    const names = namesForCaller(dir, { uid: session.uid, email: session.email });
    return NextResponse.json({ names });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-display-names GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
