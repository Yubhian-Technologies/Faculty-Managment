export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure } from "@/lib/eventRequests/http";
import { loadEventsDirectory } from "@/lib/eventsDirectory/server";

// Events directory: the events people added to their profile (FDPs, Workshops, MOOCs, Certifications) together with
// approved event requests. HOD: their departments. Principal / Vice Principal / College Admin: the whole college.
// Faculty: their own.

export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    return NextResponse.json(await loadEventsDirectory(db, user));
  } catch (err) {
    return failure(err, "college/events-directory GET");
  }
}
