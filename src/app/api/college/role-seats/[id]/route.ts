export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { forgetHeldRoles } from "@/lib/auth/liveRoles";
import { assignSeat, deactivateSeat, listSeatHistory, reactivateSeat, SeatError, seatsCol, updateSeat } from "@/lib/roles/seats";
import { assertCanAssign, requireSeatManager, RND_HEAD_SEAT_ROLE } from "@/lib/roles/seatContext";
import type { OutgoingHolderAction, RoleSeat } from "@/types/roleSeats";

// One seat: GET its holder history; PATCH to assign / vacate / edit / remove it.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireSeatManager(request);
    if (ctx.rndOnly) {
      const seatSnap = await seatsCol(getAdminDb(), ctx.collegeId).doc(id).get();
      if ((seatSnap.data() as { role?: string } | undefined)?.role !== RND_HEAD_SEAT_ROLE) assertCanAssign(ctx);
    }
    return NextResponse.json({ history: await listSeatHistory(getAdminDb(), ctx.collegeId, id) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    return handle(err, "GET");
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireSeatManager(request);
    const db = getAdminDb();
    const body = (await readJsonBody(request)) as {
      action?: "ASSIGN" | "VACATE" | "UPDATE" | "REMOVE" | "REACTIVATE";
      uid?: string;
      outgoing?: OutgoingHolderAction;
      note?: string;
      roleEmail?: string | null;
      label?: string;
    };

    const seatSnap = await seatsCol(db, ctx.collegeId).doc(id).get();
    if (!seatSnap.exists) return NextResponse.json({ error: "Seat not found" }, { status: 404 });
    const seat = { id: seatSnap.id, ...seatSnap.data() } as RoleSeat;
    assertCanAssign(ctx, seat.role);
    const previousHolder = seat.holderUid;

    if (body.action === "ASSIGN") {
      if (!body.uid) return NextResponse.json({ error: "Pick the person to put in this seat" }, { status: 400 });
      await assignSeat(db, ctx.collegeId, id, { uid: body.uid, outgoing: body.outgoing, note: body.note }, ctx.actor);
    } else if (body.action === "VACATE") {
      await assignSeat(db, ctx.collegeId, id, { uid: null, outgoing: body.outgoing }, ctx.actor);
    } else if (body.action === "UPDATE") {
      await updateSeat(db, ctx.collegeId, id, { roleEmail: body.roleEmail, label: body.label }, ctx.actor);
    } else if (body.action === "REMOVE") {
      await deactivateSeat(db, ctx.collegeId, id, ctx.actor);
    } else if (body.action === "REACTIVATE") {
      await reactivateSeat(db, ctx.collegeId, id, ctx.actor);
    } else {
      return NextResponse.json({ error: "action must be ASSIGN, VACATE, UPDATE, REMOVE or REACTIVATE" }, { status: 400 });
    }

    // Take effect immediately for everyone involved, not after the cache window.
    if (previousHolder) forgetHeldRoles(ctx.collegeId, previousHolder);
    if (body.uid) forgetHeldRoles(ctx.collegeId, body.uid);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    return handle(err, "PATCH");
  }
}

function handle(err: unknown, method: string) {
  if (err instanceof SeatError) {
    const needsOutgoing = err.message === "OUTGOING_ACTION_REQUIRED";
    return NextResponse.json(
      {
        error: needsOutgoing ? "Choose what happens to the current holder's account" : err.message,
        ...(needsOutgoing ? { code: "OUTGOING_ACTION_REQUIRED" } : {}),
      },
      { status: err.status }
    );
  }
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[college/role-seats/[id] ${method}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
