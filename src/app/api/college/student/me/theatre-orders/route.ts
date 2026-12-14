export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { notifyAdminsOfOrder, placeFoodOrderOnce, theatreCol } from "@/lib/theatre/server";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";

export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const snap = await theatreCol(db, session.collegeId, "theatreFoodOrders").where("studentId", "==", own.student.id).get();
    const orders = snap.docs.map((d) => ({ ...d.data(), id: d.id })) as unknown as { createdAtMs: number }[];
    orders.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return NextResponse.json({ orders });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-orders GET");
  }
}

// { ticketId, lines: [{ itemId, quantity }] } - delivered to the seat on that ticket.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const body = ((await readJsonBody(request)) ?? {}) as { ticketId?: string; lines?: unknown };
    if (!body.ticketId) return NextResponse.json({ error: "Select your ticket." }, { status: 400 });
    const db = getAdminDb();
    const own = await loadOwnTheatreStudent(db, session.collegeId, session.uid);
    if (!own.ok) return own.response;
    const { order, replayed } = await placeFoodOrderOnce(db, session.collegeId, own.student, body.ticketId, body.lines, Date.now(), {
      idempotencyKey: request.headers.get("idempotency-key"),
    });
    if (!replayed) await notifyAdminsOfOrder(db, session.collegeId, order, "PLACED");
    return NextResponse.json({ order, replayed }, { status: replayed ? 200 : 201 });
  } catch (err) {
    return theatreError(err, "college/student/me/theatre-orders POST");
  }
}
