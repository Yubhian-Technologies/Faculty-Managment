export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failSportsApi, locationDoc, resolveCollegeSummary } from "@/lib/sports/server";
import type { SportsCoachAssignment, SportsGame } from "@/types";

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN");
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const [gamesSnap, assignSnap] = await Promise.all([
      loc.collection("sportsGames").where("collegeIds", "array-contains", college.id).get(),
      loc.collection("sportsCoachAssignments").where("collegeId", "==", college.id).get(),
    ]);

    const games = gamesSnap.docs
      .map((d) => ({ ...(d.data() as SportsGame), id: d.id }))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

    const assignments = assignSnap.docs.map((d) => ({ ...(d.data() as SportsCoachAssignment), id: d.id }));
    return NextResponse.json({ games, assignments, locationId: college.locationId, collegeName: college.name });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/games GET");
  }
}

