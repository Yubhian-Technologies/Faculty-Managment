export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/eventRequests/http";
import { requirePaymentsManager } from "@/lib/payments/server";
import { submitClosure, verifyClosure } from "@/lib/eventRequests/service";

// Closing the event, after it ends. Only on the faculty member's own approved request; adds the event to their profile.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json({ request: await submitClosure(db, await actingUser(db, session), id, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/event-requests/[id]/closure POST");
  }
}

// Accounts verifies a submitted closure, or returns it with a reason. Accounts is a location login: ?collegeId=.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = getAdminDb();
    const session = await requirePaymentsManager(db, request);
    const { id } = await params;
    const body = (await readJson(request)) as { action?: string; reason?: string };
    if (body.action !== "VERIFY" && body.action !== "RETURN") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined;
    return NextResponse.json({ request: await verifyClosure(db, await actingUser(db, session), id, body.action, reason) });
  } catch (err) {
    return failure(err, "college/event-requests/[id]/closure PATCH");
  }
}
