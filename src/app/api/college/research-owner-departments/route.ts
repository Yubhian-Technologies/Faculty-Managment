export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

// Which department each staff member belongs to, for the R&D review lists'
// Department filter. A research record carries its owner's uid but not a
// department (only records routed through a coordinator note one), and R&D
// cannot read the faculty register. This answers just the one thing the filter
// needs - uid -> department - and nothing else about a person.
export async function GET() {
  try {
    const session = await requireCollegeMember("R_AND_D", "RND_COORDINATOR", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("facultyMembers").select("userUid", "department").get();
    const byUid: Record<string, string> = {};
    for (const d of snap.docs) {
      const { userUid, department } = d.data() as { userUid?: string; department?: string };
      if (userUid && department && department.trim()) byUid[userUid] = department.trim();
    }
    return NextResponse.json({ departments: byUid });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/research-owner-departments GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
