export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { failSportsApi, locationDoc, resolveCollegeSummary } from "@/lib/sports/server";
import type { Section, SportsEvent, SportsEventParticipant } from "@/types";

export async function GET() {
  try {
    const session = await requireCollegeMember("VICE_PRINCIPAL", "PANEL_MEMBER", "HOD", "PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const isLeadership =
      session.role === "VICE_PRINCIPAL" || session.role === "PRINCIPAL" || session.role === "SUPER_ADMIN";

    if (isLeadership) {
      const [eventsSnap, partsSnap] = await Promise.all([
        loc.collection("sportsEvents").where("createdByCollegeId", "==", college.id).get(),
        loc.collection("sportsEventParticipants").where("collegeId", "==", college.id).get(),
      ]);

      const budgetRequests = eventsSnap.docs
        .map((d) => ({ ...(d.data() as SportsEvent), id: d.id }))
        .sort((a, b) => (b.fromDate ?? "").localeCompare(a.fromDate ?? ""));

      const participantRequests = partsSnap.docs
        .map((d) => ({ ...(d.data() as SportsEventParticipant), id: d.id }))
        .sort((a, b) => (b.fromDate ?? "").localeCompare(a.fromDate ?? ""));

      return NextResponse.json({ roleView: session.role, budgetRequests, participantRequests });
    }

    // Class Teacher view (PANEL_MEMBER or HOD acting as Class Incharge)
    const candidates = await getFacultyIdCandidates(db, college.id, session.uid);
    const secSnap = await db
      .collection("colleges")
      .doc(college.id)
      .collection("sections")
      .where("facultyInchargeUid", "in", candidates.slice(0, 10))
      .get();

    const mySectionIds = new Set(secSnap.docs.map((d) => d.id));
    const mySectionKeys = new Set(
      secSnap.docs.map((d) => {
        const s = d.data() as Section;
        return `${s.department}|${s.year}|${s.name}`;
      })
    );

    const partsSnap = await loc.collection("sportsEventParticipants").where("collegeId", "==", college.id).get();
    const candidateSet = new Set(candidates);

    const participantRequests = partsSnap.docs
      .map((d) => ({ ...(d.data() as SportsEventParticipant), id: d.id }))
      .filter((p) => {
        if (p.status === "PENDING_VP") return false; // Class Teacher sees requests only after VP acts.
        if (p.sectionId && mySectionIds.has(p.sectionId)) return true;
        if (mySectionKeys.has(`${p.department}|${p.year}|${p.sectionName}`)) return true;
        return (
          (!!p.classTeacherUid && candidateSet.has(p.classTeacherUid)) ||
          (!!p.classTeacherId && candidateSet.has(p.classTeacherId))
        );
      })
      .sort((a, b) => (b.fromDate ?? "").localeCompare(a.fromDate ?? ""));

    return NextResponse.json({ roleView: "CLASS_TEACHER", budgetRequests: [], participantRequests });
  } catch (err) {
    return failSportsApi(err, "college/sports/approvals GET");
  }
}

