export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
  resolveCollegeSummary,
} from "@/lib/sports/server";
import type { SportsEnrollment, SportsSession } from "@/types";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { sessionId?: string; isActive?: boolean };

    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const ref = loc.collection("sportsEnrollments").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Enrollment not found." }, { status: 404 });
    }
    const existing = { ...(snap.data() as SportsEnrollment), id: snap.id };

    const authz = await requireAssignedCoachForGame({ session, gameId: existing.gameId });
    if (!authz.ok) return authz.response;

    let sessionId = existing.sessionId;
    let sessionName = existing.sessionName;
    if (body.sessionId && body.sessionId !== existing.sessionId) {
      const sessSnap = await loc.collection("sportsSessions").doc(body.sessionId).get();
      if (!sessSnap.exists) {
        return NextResponse.json({ error: "Target session not found." }, { status: 404 });
      }
      const spSession = sessSnap.data() as SportsSession;
      if (spSession.gameId !== existing.gameId || !spSession.isActive) {
        return NextResponse.json({ error: "Target session is inactive or belongs to another game." }, { status: 400 });
      }
      sessionId = sessSnap.id;
      sessionName = spSession.name;
    }

    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive;
    const now = new Date();
    await ref.update({ sessionId, sessionName, isActive, updatedAt: now });
    return NextResponse.json({
      enrollment: { ...existing, sessionId, sessionName, isActive, updatedAt: now.toISOString() },
    });
  } catch (err) {
    return failSportsApi(err, "college/sports/enrollments/[id] PATCH");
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

    const ref = locationDoc(db, college.locationId).collection("sportsEnrollments").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Enrollment not found." }, { status: 404 });
    }
    const existing = snap.data() as SportsEnrollment;
    const authz = await requireAssignedCoachForGame({ session, gameId: existing.gameId });
    if (!authz.ok) return authz.response;

    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failSportsApi(err, "college/sports/enrollments/[id] DELETE");
  }
}

