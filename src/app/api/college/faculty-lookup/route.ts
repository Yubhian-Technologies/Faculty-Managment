export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";

// Looks up an internal author's name by Employee ID, within the caller's own
// college only - used when recording a publication's Internal author (see
// PublicationDetailsForm) so their name is pulled from the real record
// instead of being retyped by hand.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    const params = new URL(request.url).searchParams;
    const employeeId = params.get("employeeId")?.trim();
    const db = getAdminDb();

    // Picker mode: every faculty member with the department they belong to, so the form can
    // ask Department first, then a searchable faculty list. Resigned / retired people are
    // included and flagged `former` - the picker hides them unless asked, so a long-serving
    // colleague who has since left can still be named as a co-author of work done here.
    if (params.get("list") === "1") {
      const all = await db.collection("colleges").doc(session.collegeId).collection("facultyMembers").get();
      const sorted = all.docs
        .map((d) => ({ id: d.id, f: d.data() as { employeeId?: string; legalName?: string; honorific?: string; department?: string; status?: string } }))
        .filter(({ f }) => f.employeeId && f.department)
        .map(({ id, f }) => ({
          id, employeeId: f.employeeId as string, name: facultyDisplayName(f), department: f.department as string,
          former: f.status === "RESIGNED" || f.status === "RETIRED",
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      // Each department's people in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page).
      const arranged = await arrangeFacultyRows(db, session.collegeId, sorted, (r) => ({ department: r.department, facultyId: r.id }));
      const faculty = arranged.map((r) => ({ employeeId: r.employeeId, name: r.name, department: r.department, former: r.former }));
      return NextResponse.json({ faculty });
    }

    if (!employeeId) return NextResponse.json({ error: "employeeId required" }, { status: 400 });
    const snap = await db.collection("colleges").doc(session.collegeId).collection("facultyMembers")
      .where("employeeId", "==", employeeId).limit(1).get();
    if (snap.empty) return NextResponse.json({ error: "No faculty member found with that Employee ID" }, { status: 404 });

    const f = snap.docs[0].data() as { legalName?: string };
    return NextResponse.json({ name: facultyDisplayName(f) });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-lookup GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
