export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/eventRequests/http";
import { submitPlan } from "@/lib/eventRequests/service";

// The faculty member's work adjustment plan: who covers each class they will miss. Only on their own approved request.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json({ request: await submitPlan(db, await actingUser(db, session), id, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/event-requests/[id]/plan POST");
  }
}
