export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { validateSessionInput } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
} from "@/lib/sports/server";

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const body = (await readJsonBody(request)) as {
      gameId?: string;
      name?: string;
      startTime?: string;
      endTime?: string;
      daysOfWeek?: number[];
    };

    const gameId = String(body.gameId ?? "").trim();
    if (!gameId) {
      return NextResponse.json({ error: "Game ID is required." }, { status: 400 });
    }

    const parsed = validateSessionInput(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const { db, college, coach, game } = authz;
    const col = locationDoc(db, college.locationId).collection("sportsSessions");
    const existingSnap = await col.where("gameId", "==", game.id).get();
    const dup = existingSnap.docs.find(
      (d) => String((d.data() as { name?: string }).name ?? "").trim().toLowerCase() === parsed.name.toLowerCase()
    );
    if (dup) {
      return NextResponse.json(
        { error: `A "${parsed.name}" session already exists for this game. Use a distinct name like Morning or Evening.` },
        { status: 409 }
      );
    }

    const ref = col.doc();
    const now = new Date();
    const payload = {
      locationId: college.locationId,
      gameId: game.id,
      gameName: game.name,
      name: parsed.name,
      startTime: parsed.startTime,
      endTime: parsed.endTime,
      daysOfWeek: parsed.daysOfWeek,
      createdByUid: session.uid,
      createdByName: coach.name,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    await ref.set(payload);
    return NextResponse.json(
      { session: { id: ref.id, ...payload, createdAt: now.toISOString(), updatedAt: now.toISOString() } },
      { status: 201 }
    );
  } catch (err) {
    return failSportsApi(err, "college/sports/sessions POST");
  }
}

