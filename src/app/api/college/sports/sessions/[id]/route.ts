export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { validateSessionInput } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
  resolveCollegeSummary,
} from "@/lib/sports/server";
import type { SportsSession } from "@/types";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      name?: string;
      startTime?: string;
      endTime?: string;
      daysOfWeek?: number[];
      isActive?: boolean;
    };

    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const ref = locationDoc(db, college.locationId).collection("sportsSessions").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    const existing = { ...(snap.data() as SportsSession), id: snap.id };

    const authz = await requireAssignedCoachForGame({ session, gameId: existing.gameId });
    if (!authz.ok) return authz.response;

    const parsed = validateSessionInput({
      name: body.name ?? existing.name,
      startTime: body.startTime ?? existing.startTime,
      endTime: body.endTime ?? existing.endTime,
      daysOfWeek: body.daysOfWeek ?? existing.daysOfWeek,
    });
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const col = locationDoc(db, college.locationId).collection("sportsSessions");
    const siblingsSnap = await col.where("gameId", "==", existing.gameId).get();
    const dup = siblingsSnap.docs.find(
      (d) =>
        d.id !== id &&
        String((d.data() as { name?: string }).name ?? "").trim().toLowerCase() === parsed.name.toLowerCase()
    );
    if (dup) {
      return NextResponse.json(
        { error: `Another session for this game is already named "${parsed.name}".` },
        { status: 409 }
      );
    }

    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive;
    const now = new Date();
    const batch = db.batch();
    batch.update(ref, {
      name: parsed.name,
      startTime: parsed.startTime,
      endTime: parsed.endTime,
      daysOfWeek: parsed.daysOfWeek,
      isActive,
      updatedAt: now,
    });

    if (parsed.name !== existing.name) {
      const enrollSnap = await locationDoc(db, college.locationId)
        .collection("sportsEnrollments")
        .where("sessionId", "==", id)
        .get();
      for (const doc of enrollSnap.docs) {
        batch.update(doc.ref, { sessionName: parsed.name, updatedAt: now });
      }
    }

    await batch.commit();
    return NextResponse.json({
      session: { ...existing, ...parsed, isActive, updatedAt: now.toISOString() },
    });
  } catch (err) {
    return failSportsApi(err, "college/sports/sessions/[id] PATCH");
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { id } = await params;
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const ref = locationDoc(db, college.locationId).collection("sportsSessions").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Session not found." }, { status: 404 });
    }
    const existing = snap.data() as SportsSession;
    const authz = await requireAssignedCoachForGame({ session, gameId: existing.gameId });
    if (!authz.ok) return authz.response;

    const enrollSnap = await locationDoc(db, college.locationId)
      .collection("sportsEnrollments")
      .where("sessionId", "==", id)
      .where("isActive", "==", true)
      .limit(1)
      .get();
    if (!enrollSnap.empty) {
      return NextResponse.json(
        { error: "Reassign or remove students from this session before deleting it." },
        { status: 409 }
      );
    }

    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failSportsApi(err, "college/sports/sessions/[id] DELETE");
  }
}

