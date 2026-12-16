export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

const ALLOWED = ["ADMINISTRATION", "SUPER_ADMIN", "LOCATION_STAFF_ADMIN"] as const;

export async function GET(request: Request) {
  try {
    const session = await requireRole(...ALLOWED);
    const { searchParams } = new URL(request.url);
    const locationId = searchParams.get("locationId") || session.locationId;
    if (!locationId) {
      return NextResponse.json({ error: "Location is required." }, { status: 400 });
    }
    if (session.role !== "SUPER_ADMIN" && session.locationId !== locationId) {
      return NextResponse.json({ error: "You do not have access to this location." }, { status: 403 });
    }

    const db = getAdminDb();
    const [gamesSnap, collegesSnap, coachesSnap] = await Promise.all([
      db.collection("locations").doc(locationId).collection("sportsGames").orderBy("name").get(),
      db.collection("colleges").where("locationId", "==", locationId).get(),
      db.collection("locations").doc(locationId).collection("sportsCoachAssignments").get(),
    ]);

    const coachCounts = new Map<string, number>();
    for (const d of coachesSnap.docs) {
      const gid = String(d.get("gameId") ?? "");
      if (gid) coachCounts.set(gid, (coachCounts.get(gid) ?? 0) + 1);
    }

    const colleges = collegesSnap.docs
      .map((d) => ({ id: d.id, name: String(d.get("name") ?? ""), code: String(d.get("code") ?? ""), isActive: d.get("isActive") !== false }))
      .filter((c) => c.isActive)
      .sort((a, b) => a.name.localeCompare(b.name));

    const games = gamesSnap.docs.map((d) => ({
      id: d.id,
      ...d.data(),
      coachCount: coachCounts.get(d.id) ?? 0,
    }));

    return NextResponse.json({ locationId, games, colleges });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/sports GET]", err);
    return NextResponse.json({ error: "Unable to load sports games." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole(...ALLOWED);
    const body = (await readJsonBody(request)) as {
      locationId?: string;
      name?: string;
      code?: string;
      description?: string;
      collegeIds?: string[];
    };

    const locationId = body.locationId || session.locationId;
    const name = body.name?.trim();
    const code = body.code?.trim().toUpperCase() || "";
    const description = body.description?.trim() || "";
    const collegeIds = Array.isArray(body.collegeIds) ? [...new Set(body.collegeIds.map((x) => String(x).trim()).filter(Boolean))] : [];

    if (!locationId || !name) {
      return NextResponse.json({ error: "Game name and location are required." }, { status: 400 });
    }
    if (session.role !== "SUPER_ADMIN" && session.locationId !== locationId) {
      return NextResponse.json({ error: "You do not have access to this location." }, { status: 403 });
    }
    if (collegeIds.length === 0) {
      return NextResponse.json({ error: "Select at least one college in this location." }, { status: 400 });
    }

    const db = getAdminDb();
    const locRef = db.collection("locations").doc(locationId);
    const [collegesSnap, existingSnap, actorSnap] = await Promise.all([
      db.collection("colleges").where("locationId", "==", locationId).get(),
      locRef.collection("sportsGames").get(),
      locRef.collection("locationUsers").doc(session.uid).get(),
    ]);

    const collegeNameById = new Map(collegesSnap.docs.map((d) => [d.id, String(d.get("name") ?? d.id)]));
    const invalid = collegeIds.filter((id) => !collegeNameById.has(id));
    if (invalid.length > 0) {
      return NextResponse.json({ error: "One or more selected colleges do not belong to this location." }, { status: 400 });
    }
    const duplicate = existingSnap.docs.some((d) => String(d.get("name") ?? "").trim().toLowerCase() === name.toLowerCase());
    if (duplicate) {
      return NextResponse.json({ error: `Game "${name}" already exists in this location.` }, { status: 409 });
    }

    const now = new Date();
    const collegeNames = Object.fromEntries(collegeIds.map((id) => [id, collegeNameById.get(id)!]));
    const actorName = String(actorSnap.data()?.name ?? session.email ?? "Location Admin");
    const docRef = locRef.collection("sportsGames").doc();
    const payload = {
      locationId,
      name,
      ...(code ? { code } : {}),
      ...(description ? { description } : {}),
      collegeIds,
      collegeNames,
      isActive: true,
      createdByUid: session.uid,
      createdByName: actorName,
      createdAt: now,
      updatedAt: now,
    };
    await docRef.set(payload);

    return NextResponse.json({ game: { id: docRef.id, ...payload, coachCount: 0 } }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/sports POST]", err);
    return NextResponse.json({ error: "Unable to create game." }, { status: 500 });
  }
}

