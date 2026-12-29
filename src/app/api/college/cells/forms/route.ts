export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure } from "@/lib/http/collegeRoute";
import { listMyForms, listOverseenForms } from "@/lib/cells/registrationService";

// The registration forms of the events I raised or whose cell I head, with how many registered: the history of past events.
// ?view=overseen: for an HOD / Principal / Vice Principal, the forms of the events whose registrations they may see (view only).
export async function GET(request: Request) {
  try {
    const overseen = new URL(request.url).searchParams.get("view") === "overseen";
    const session = await requireCollegeMember("PANEL_MEMBER", ...(overseen ? (["HOD", "PRINCIPAL", "VICE_PRINCIPAL"] as const) : []));
    const db = getAdminDb();
    if (overseen) return NextResponse.json({ forms: await listOverseenForms(db, await actingUser(db, session)) });
    return NextResponse.json({ forms: await listMyForms(db, await actingUser(db, session)) });
  } catch (err) {
    return failure(err, "college/cells/forms GET");
  }
}
