export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { decidingOfficeUnits } from "@/lib/officeUnits/server";
import { libraryModulesOf } from "@/lib/library/desk";

/** What the signed-in person does for an office unit: decides requests, heads a unit, works the library desk. */
export async function GET() {
  try {
    const session = await requireCollegeMember("COLLEGE_STAFF", "COLLEGE_OFFICE", "LIBRARY", "EXAM_CELL", "T_AND_P", "PRINCIPAL", "VICE_PRINCIPAL");
    const [units, modules] = await Promise.all([
      decidingOfficeUnits(getAdminDb(), session.collegeId, session.uid),
      libraryModulesOf(session.collegeId, session.uid),
    ]);
    return NextResponse.json({ approves: units.all, heads: units.headed, libraryModules: modules ?? [] });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/office-units/me]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
