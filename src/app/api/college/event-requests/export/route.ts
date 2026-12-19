export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, failure } from "@/lib/eventRequests/http";
import { listAll } from "@/lib/eventRequests/service";
import { overlapsRange } from "@/lib/eventRequests/report";
import type { EventRequest } from "@/lib/eventRequests/types";

// Every request whose event falls in ?from=&to= (YYYY-MM-DD), for the Event Requests report.
// HOD: the departments they oversee. Principal / Vice Principal / College Admin: the whole college.

const PAGE = 100;
const MAX_PAGES = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const url = new URL(request.url);
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!DAY.test(from) || !DAY.test(to) || to < from) throw new ApprovalError("INVALID", "Choose a valid date range.", 400);

    // Page through everything (newest first); the cursor is the last request's creation time.
    const found: EventRequest[] = [];
    let before: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await listAll(db, user, { limit: PAGE, ...(before ? { before } : {}) });
      found.push(...page.filter((r) => overlapsRange(r, from, to)));
      if (page.length < PAGE) break;
      before = page[page.length - 1].createdAt;
    }
    return NextResponse.json({ requests: found });
  } catch (err) {
    return failure(err, "college/event-requests/export GET");
  }
}
