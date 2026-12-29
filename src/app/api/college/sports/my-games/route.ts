export const dynamic = "force-dynamic";

import { compareRollNumbers } from "@/lib/students/listOrder";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import {
  failSportsApi,
  locationDoc,
  resolveCollegeSummary,
  resolveSpecialFacultyByUid,
} from "@/lib/sports/server";
import type {
  SportsCoachAssignment,
  SportsEnrollment,
  SportsGame,
  SportsSession,
} from "@/types";

export async function GET() {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY", "PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const coach =
      session.role === "SPECIAL_FACULTY"
        ? await resolveSpecialFacultyByUid(db, college.id, session.uid)
        : null;

    if (session.role === "SPECIAL_FACULTY" && (!coach || coach.status !== "ACTIVE")) {
      return NextResponse.json({ coach: null, games: [], sessions: [], enrollments: [], assignments: [] });
    }

    const assignSnap = coach
      ? await loc
          .collection("sportsCoachAssignments")
          .where("collegeId", "==", college.id)
          .where("facultyId", "==", coach.id)
          .get()
      : await loc.collection("sportsCoachAssignments").where("collegeId", "==", college.id).get();

    const assignments = assignSnap.docs.map((d) => ({ ...(d.data() as SportsCoachAssignment), id: d.id }));
    const gameIds = Array.from(new Set(assignments.map((a) => a.gameId)));

    if (gameIds.length === 0) {
      return NextResponse.json({ coach, college, games: [], sessions: [], enrollments: [], assignments });
    }

    const gameSnaps = await db.getAll(...gameIds.map((id) => loc.collection("sportsGames").doc(id)));
    const games = gameSnaps
      .filter((s) => s.exists)
      .map((s) => ({ ...(s.data() as SportsGame), id: s.id }))
      .filter((g) => g.isActive && Array.isArray(g.collegeIds) && g.collegeIds.includes(college.id))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

    const allowedGameIds = new Set(games.map((g) => g.id));

    const [sessSnap, enrollSnap] = await Promise.all([
      loc.collection("sportsSessions").get(),
      loc.collection("sportsEnrollments").where("isActive", "==", true).get(),
    ]);

    const sessions = sessSnap.docs
      .map((d) => ({ ...(d.data() as SportsSession), id: d.id }))
      .filter((s) => allowedGameIds.has(s.gameId))
      .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));

    const enrollments = enrollSnap.docs
      .map((d) => ({ ...(d.data() as SportsEnrollment), id: d.id }))
      .filter((e) => allowedGameIds.has(e.gameId))
      .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));

    return NextResponse.json({ coach, college, games, sessions, enrollments, assignments });
  } catch (err) {
    return failSportsApi(err, "college/sports/my-games GET");
  }
}

