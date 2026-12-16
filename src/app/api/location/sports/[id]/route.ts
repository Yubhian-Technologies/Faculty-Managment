export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

const ALLOWED = ["ADMINISTRATION", "SUPER_ADMIN", "LOCATION_STAFF_ADMIN"] as const;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireRole(...ALLOWED);
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      locationId?: string;
      name?: string;
      code?: string;
      description?: string;
      collegeIds?: string[];
      isActive?: boolean;
    };

    const locationId = body.locationId || session.locationId;
    if (!locationId) return NextResponse.json({ error: "Location is required." }, { status: 400 });
    if (session.role !== "SUPER_ADMIN" && session.locationId !== locationId) {
      return NextResponse.json({ error: "You do not have access to this location." }, { status: 403 });
    }

    const db = getAdminDb();
    const locRef = db.collection("locations").doc(locationId);
    const gameRef = locRef.collection("sportsGames").doc(id);
    const snap = await gameRef.get();
    if (!snap.exists) return NextResponse.json({ error: "Game not found." }, { status: 404 });

    const update: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) return NextResponse.json({ error: "Game name cannot be empty." }, { status: 400 });
      const all = await locRef.collection("sportsGames").get();
      if (all.docs.some((d) => d.id !== id && String(d.get("name") ?? "").trim().toLowerCase() === name.toLowerCase())) {
        return NextResponse.json({ error: `Game "${name}" already exists in this location.` }, { status: 409 });
      }
      update.name = name;
    }
    if (body.code !== undefined) update.code = body.code.trim().toUpperCase();
    if (body.description !== undefined) update.description = body.description.trim();
    if (typeof body.isActive === "boolean") update.isActive = body.isActive;
    if (body.collegeIds !== undefined) {
      const collegeIds = [...new Set(body.collegeIds.map((x) => String(x).trim()).filter(Boolean))];
      if (collegeIds.length === 0) return NextResponse.json({ error: "Select at least one college in this location." }, { status: 400 });
      const collegesSnap = await db.collection("colleges").where("locationId", "==", locationId).get();
      const map = new Map(collegesSnap.docs.map((d) => [d.id, String(d.get("name") ?? d.id)]));
      if (collegeIds.some((cid) => !map.has(cid))) {
        return NextResponse.json({ error: "One or more selected colleges do not belong to this location." }, { status: 400 });
      }
      update.collegeIds = collegeIds;
      update.collegeNames = Object.fromEntries(collegeIds.map((cid) => [cid, map.get(cid)!]));
    }

    await gameRef.update(update);
    const updated = await gameRef.get();
    return NextResponse.json({ game: { id: updated.id, ...updated.data() } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/sports/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to update game." }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireRole(...ALLOWED);
    const { id } = await params;
    const locationId = new URL(request.url).searchParams.get("locationId") || session.locationId;
    if (!locationId) return NextResponse.json({ error: "Location is required." }, { status: 400 });
    if (session.role !== "SUPER_ADMIN" && session.locationId !== locationId) {
      return NextResponse.json({ error: "You do not have access to this location." }, { status: 403 });
    }

    const db = getAdminDb();
    const locRef = db.collection("locations").doc(locationId);
    const gameRef = locRef.collection("sportsGames").doc(id);
    const [snap, enrollmentsSnap] = await Promise.all([
      gameRef.get(),
      locRef.collection("sportsEnrollments").where("gameId", "==", id).limit(1).get(),
    ]);
    if (!snap.exists) return NextResponse.json({ error: "Game not found." }, { status: 404 });
    if (!enrollmentsSnap.empty) {
      return NextResponse.json({ error: "Students are already enrolled in this game. Deactivate it instead of deleting." }, { status: 409 });
    }

    await gameRef.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[location/sports/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to delete game." }, { status: 500 });
  }
}

