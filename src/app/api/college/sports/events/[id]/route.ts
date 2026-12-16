export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { notifyRole } from "@/lib/notify";
import { upsertEventParticipants, type ParticipantTarget } from "@/lib/sports/eventsServer";
import { buildSportsEventBudget } from "@/lib/sports/logic";
import {
  failSportsApi,
  locationDoc,
  requireAssignedCoachForGame,
  resolveCollegeSummary,
} from "@/lib/sports/server";
import type { SportsEvent } from "@/types";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      participants?: ParticipantTarget[];
      budget?: {
        studentsAffording?: { amount?: unknown; remarks?: unknown };
        collegeAffording?: { amount?: unknown; remarks?: unknown };
      };
    };

    const db = getAdminDb();
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (!college || !college.locationId) {
      return NextResponse.json({ error: "College is not mapped to a location." }, { status: 400 });
    }

    const loc = locationDoc(db, college.locationId);
    const ref = loc.collection("sportsEvents").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Sports event not found." }, { status: 404 });
    }
    const event = { ...(snap.data() as SportsEvent), id: snap.id };

    const authz = await requireAssignedCoachForGame({ session, gameId: event.gameId });
    if (!authz.ok) return authz.response;

    const now = new Date();
    let updatedEvent = event;

    if (body.budget) {
      if (event.budgetApproval.status === "APPROVED") {
        return NextResponse.json({ error: "Cannot modify an already approved budget." }, { status: 400 });
      }
      const budgetCheck = buildSportsEventBudget(body.budget);
      if (!budgetCheck.ok) {
        return NextResponse.json({ error: budgetCheck.error }, { status: 400 });
      }
      const nextBudgetApproval = {
        collegeId: event.createdByCollegeId,
        status: "PENDING_VP" as const,
      };
      await ref.update({ budget: budgetCheck.budget, budgetApproval: nextBudgetApproval, updatedAt: now });
      updatedEvent = { ...event, budget: budgetCheck.budget, budgetApproval: nextBudgetApproval };

      await notifyRole(
        db,
        event.createdByCollegeId,
        "VICE_PRINCIPAL",
        "SPORTS_BUDGET_APPROVAL",
        "Updated Sports Event Budget",
        `${authz.coach.name} updated the budget for "${event.title}" (Total Rs.${budgetCheck.budget.totalAmount}).`,
        "/vice-principal/sports-approvals"
      );
    }

    const targets = Array.isArray(body.participants) ? body.participants : [];
    const { added, skipped } = targets.length
      ? await upsertEventParticipants({
          db,
          event: updatedEvent,
          targets,
          allowedCollegeIds: authz.game.collegeIds,
        })
      : { added: [], skipped: [] };

    return NextResponse.json({ event: updatedEvent, addedParticipants: added, skippedParticipants: skipped });
  } catch (err) {
    return failSportsApi(err, "college/sports/events/[id] PATCH");
  }
}

