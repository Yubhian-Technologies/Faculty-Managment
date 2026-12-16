import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { isCollegeAdmin, type SessionPayload } from "@/lib/auth/verifySession";
import { badBodyResponse } from "@/lib/http/readJsonBody";
import type { SpecialFacultyMember, SportsCoachAssignment, SportsGame } from "@/types";

export interface CollegeSummary {
  id: string;
  name: string;
  code: string;
  locationId: string;
}

/** Returns standard HTTP error responses for Sports & Special Faculty API handlers. */
export function failSportsApi(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT" || err.message === "NO_LOCATION_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

/** Ensures only true College Admin (or Super Admin) performs College Admin-only setup actions. */
export function forbidUnlessCollegeAdmin(session: SessionPayload): NextResponse | null {
  if (session.role === "SUPER_ADMIN" || isCollegeAdmin(session)) return null;
  return NextResponse.json({ error: "Only College Admin can manage Special Faculty and coach assignments." }, { status: 403 });
}

/** Loads a college's summary including its `locationId`. */
export async function resolveCollegeSummary(db: Firestore, collegeId: string): Promise<CollegeSummary | null> {
  const snap = await db.collection("colleges").doc(collegeId).get();
  if (!snap.exists) return null;
  const data = snap.data() as { name?: string; code?: string; locationId?: string };
  return {
    id: snap.id,
    name: data.name ?? snap.id,
    code: data.code ?? "",
    locationId: data.locationId ?? "",
  };
}

/** Returns all colleges in `locationId` (optionally only active ones). */
export async function loadLocationColleges(db: Firestore, locationId: string, activeOnly = true): Promise<CollegeSummary[]> {
  const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
  return snap.docs
    .map((d) => {
      const data = d.data() as { name?: string; code?: string; isActive?: boolean; locationId?: string };
      return { id: d.id, name: data.name ?? d.id, code: data.code ?? "", locationId: data.locationId ?? locationId, isActive: data.isActive !== false };
    })
    .filter((c) => !activeOnly || c.isActive)
    .map(({ id, name, code, locationId: loc }) => ({ id, name, code, locationId: loc }));
}

export function locationDoc(db: Firestore, locationId: string) {
  return db.collection("locations").doc(locationId);
}

/** Finds the SpecialFacultyMember linked to `uid` in `collegeId`. */
export async function resolveSpecialFacultyByUid(
  db: Firestore,
  collegeId: string,
  uid: string
): Promise<SpecialFacultyMember | null> {
  const snap = await db
    .collection("colleges")
    .doc(collegeId)
    .collection("specialFaculty")
    .where("userUid", "==", uid)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { ...(doc.data() as SpecialFacultyMember), id: doc.id };
}

/** Resolves coach profile, college summary, and verifies coach assignment to `gameId`. */
export async function requireAssignedCoachForGame(params: {
  session: SessionPayload & { collegeId: string };
  gameId: string;
}): Promise<
  | {
      ok: true;
      db: Firestore;
      college: CollegeSummary;
      coach: SpecialFacultyMember;
      game: SportsGame;
      assignment: SportsCoachAssignment;
    }
  | { ok: false; response: NextResponse }
> {
  const db = getAdminDb();
  const college = await resolveCollegeSummary(db, params.session.collegeId);
  if (!college || !college.locationId) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Your college is not mapped to a location." }, { status: 400 }),
    };
  }
  const coach = await resolveSpecialFacultyByUid(db, college.id, params.session.uid);
  if (!coach || coach.status !== "ACTIVE") {
    return {
      ok: false,
      response: NextResponse.json({ error: "No active Special Faculty profile found for your login." }, { status: 403 }),
    };
  }

  const assignmentId = `${params.gameId}__${college.id}__${coach.id}`;
  const [gameSnap, assignSnap] = await Promise.all([
    locationDoc(db, college.locationId).collection("sportsGames").doc(params.gameId).get(),
    locationDoc(db, college.locationId).collection("sportsCoachAssignments").doc(assignmentId).get(),
  ]);

  if (!gameSnap.exists) {
    return { ok: false, response: NextResponse.json({ error: "Game not found." }, { status: 404 }) };
  }
  const game = { ...(gameSnap.data() as SportsGame), id: gameSnap.id };
  if (!game.isActive || !Array.isArray(game.collegeIds) || !game.collegeIds.includes(college.id)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "This game is inactive or does not include your college." }, { status: 403 }),
    };
  }
  if (!assignSnap.exists) {
    return {
      ok: false,
      response: NextResponse.json({ error: "You are not assigned as a coach for this game." }, { status: 403 }),
    };
  }
  const assignment = { ...(assignSnap.data() as SportsCoachAssignment), id: assignSnap.id };
  return { ok: true, db, college, coach, game, assignment };
}

/** Loads actor display name from college users collection (with fallback to email). */
export async function resolveUserDisplayName(db: Firestore, collegeId: string, uid: string, fallback: string): Promise<string> {
  const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
  const name = (snap.data() as { name?: string } | undefined)?.name;
  return name?.trim() || fallback;
}

