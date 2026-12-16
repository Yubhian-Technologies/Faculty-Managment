export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { notifyRole } from "@/lib/notify";
import { upsertEventParticipants, type ParticipantTarget } from "@/lib/sports/eventsServer";
import { buildSportsEventBudget, expandEventDates } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
  resolveCollegeSummary,
  resolveSpecialFacultyByUid,
} from "@/lib/sports/server";
import type { SportsCoachAssignment, SportsEvent, SportsEventParticipant } from "@/types";

export async function GET() {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    let gameFilter: Set<string> | null = null;
    if (session.role === "SPECIAL_FACULTY") {
      const coach = await resolveSpecialFacultyByUid(db, college.id, session.uid);
      if (!coach) return NextResponse.json({ events: [], participants: [] });
      const assignSnap = await loc
        .collection("sportsCoachAssignments")
        .where("collegeId", "==", college.id)
        .where("facultyId", "==", coach.id)
        .get();
      gameFilter = new Set(assignSnap.docs.map((d) => (d.data() as SportsCoachAssignment).gameId));
    }

    const [eventsSnap, partsSnap] = await Promise.all([
      loc.collection("sportsEvents").get(),
      loc.collection("sportsEventParticipants").get(),
    ]);

    const events = eventsSnap.docs
      .map((d) => ({ ...(d.data() as SportsEvent), id: d.id }))
      .filter((e) => !gameFilter || gameFilter.has(e.gameId))
      .sort((a, b) => (b.fromDate ?? "").localeCompare(a.fromDate ?? ""));

    const allowedEventIds = new Set(events.map((e) => e.id));
    const participants = partsSnap.docs
      .map((d) => ({ ...(d.data() as SportsEventParticipant), id: d.id }))
      .filter((p) => allowedEventIds.has(p.eventId));

    return NextResponse.json({ events, participants });
  } catch (err) {
    return failSportsApi(err, "college/sports/events GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const body = (await readJsonBody(request)) as {
      gameId?: string;
      title?: string;
      venue?: string;
      description?: string;
      fromDate?: string;
      toDate?: string;
      budget?: {
        studentsAffording?: { amount?: unknown; remarks?: unknown };
        collegeAffording?: { amount?: unknown; remarks?: unknown };
      };
      participants?: ParticipantTarget[];
    };

    const gameId = String(body.gameId ?? "").trim();
    const title = String(body.title ?? "").trim();
    const venue = String(body.venue ?? "").trim();
    const description = String(body.description ?? "").trim();
    const fromDate = String(body.fromDate ?? "").trim();
    const toDate = String(body.toDate ?? "").trim();

    if (!gameId || !title) {
      return NextResponse.json({ error: "Game and event title are required." }, { status: 400 });
    }
    const datesCheck = expandEventDates(fromDate, toDate);
    if (!datesCheck.ok) {
      return NextResponse.json({ error: datesCheck.error }, { status: 400 });
    }
    const budgetCheck = buildSportsEventBudget(body.budget ?? {});
    if (!budgetCheck.ok) {
      return NextResponse.json({ error: budgetCheck.error }, { status: 400 });
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const { db, college, coach, game } = authz;
    const loc = locationDoc(db, college.locationId);
    const ref = loc.collection("sportsEvents").doc();
    const now = new Date();

    const eventDoc: Omit<SportsEvent, "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date } = {
      id: ref.id,
      locationId: college.locationId,
      gameId: game.id,
      gameName: game.name,
      title,
      ...(venue ? { venue } : {}),
      ...(description ? { description } : {}),
      fromDate,
      toDate,
      createdByUid: session.uid,
      createdByName: coach.name,
      createdByCollegeId: college.id,
      createdByCollegeName: college.name,
      budget: budgetCheck.budget,
      budgetApproval: {
        collegeId: college.id,
        status: "PENDING_VP",
      },
      createdAt: now,
      updatedAt: now,
    };

    await ref.set(eventDoc);

    // Notify Coach's college Vice Principal about the 2-row budget request.
    await notifyRole(
      db,
      college.id,
      "VICE_PRINCIPAL",
      "SPORTS_BUDGET_APPROVAL",
      "Sports Event Budget Approval",
      `${coach.name} submitted budget for "${title}" (${game.name}): Students Affording Rs.${budgetCheck.budget.studentsAffording.amount}, College Affording Rs.${budgetCheck.budget.collegeAffording.amount}.`,
      "/vice-principal/sports-approvals"
    );

    const targets = Array.isArray(body.participants) ? body.participants : [];
    const { added, skipped } = await upsertEventParticipants({
      db,
      event: { ...eventDoc, createdAt: now.toISOString(), updatedAt: now.toISOString() },
      targets,
      allowedCollegeIds: game.collegeIds,
    });

    return NextResponse.json(
      {
        event: { ...eventDoc, createdAt: now.toISOString(), updatedAt: now.toISOString() },
        addedParticipants: added,
        skippedParticipants: skipped,
      },
      { status: 201 }
    );
  } catch (err) {
    return failSportsApi(err, "college/sports/events POST");
  }
}

