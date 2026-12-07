export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { requirePaymentsManager } from "@/lib/payments/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, failure, pageOptions, readJson } from "@/lib/eventRequests/http";
import { createEvent, listAll, listInbox, listMine } from "@/lib/eventRequests/service";

// Event requests (internal and external events raised by faculty).
//   GET  ?view=mine   requests I raised
//   GET  ?view=inbox  requests waiting for MY decision (HOD / Principal / Vice Principal / Accounts)
//   GET  ?view=all    everything I oversee (HOD: own departments; Principal / Vice Principal / Accounts: all)
//   Accounts adds ?collegeId= (the college must be in its location).
//   POST              a faculty member raises a request

export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const session = new URL(request.url).searchParams.get("collegeId")
      ? await requirePaymentsManager(db, request)
      : await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const user = await actingUser(db, session);
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "mine";
    const opts = pageOptions(url);

    if (view === "mine") return NextResponse.json({ requests: await listMine(db, user, opts) });
    if (view === "inbox") return NextResponse.json({ requests: await listInbox(db, user, opts) });
    if (view === "all") return NextResponse.json({ requests: await listAll(db, user, opts) });
    throw new ApprovalError("INVALID", "Unknown view", 400);
  } catch (err) {
    return failure(err, "college/event-requests GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const body = await readJson(request);
    return NextResponse.json({ request: await createEvent(db, user, body) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/event-requests POST");
  }
}
