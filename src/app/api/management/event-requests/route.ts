export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { APPROVAL_COLLECTION, ApprovalError } from "@/lib/approvals";
import { actingUser, failure, readJson } from "@/lib/eventRequests/http";
import { decide } from "@/lib/eventRequests/service";
import { EVENT_REQUEST_KIND, type EventRequest, type EventRequestPayload } from "@/lib/eventRequests/types";
import { store } from "@/lib/eventRequests/wiring";

// Management > Event Requests: requests routed to Management (a Principal's own, as with their leave), across every college.
//   GET             what waits for Management, each with its college; ?view=all = every request routed to Management, decided or not
//   PATCH {collegeId, id, action: APPROVE | REJECT, remark}
export async function GET(request: Request) {
  try {
    await requireManagement();
    const db = getAdminDb();
    const all = new URL(request.url).searchParams.get("view") === "all";
    const colleges = await db.collection("colleges").get();
    const lists = await Promise.all(colleges.docs.map(async (c) => {
      // array-contains with one equality filter needs no composite index.
      const rows = all
        ? (await db.collection("colleges").doc(c.id).collection(APPROVAL_COLLECTION).where("kind", "==", EVENT_REQUEST_KIND).where("chain", "array-contains", "MANAGEMENT").limit(100).get()).docs.map((d) => d.data() as EventRequest)
        : await store(db).listByPendingKeys<EventRequestPayload>(c.id, EVENT_REQUEST_KIND, ["MANAGEMENT|*"], { limit: 100 });
      const collegeName = (c.data() as { name?: string }).name ?? c.id;
      return rows.map((r) => ({ ...r, collegeName }));
    }));
    return NextResponse.json({ requests: lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)) as (EventRequest & { collegeName: string })[] });
  } catch (err) {
    return failure(err, "management/event-requests GET");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireManagement();
    const db = getAdminDb();
    const body = (await readJson(request)) as { collegeId?: string; id?: string; action?: string; remark?: string };
    if (!body.collegeId || !body.id) throw new ApprovalError("INVALID", "Choose a request.", 400);
    if (body.action !== "APPROVE" && body.action !== "REJECT") throw new ApprovalError("INVALID", "Unknown action", 400);
    const user = await actingUser(db, { ...session, collegeId: body.collegeId });
    const remark = typeof body.remark === "string" ? body.remark.slice(0, 500) : undefined;
    return NextResponse.json({ request: await decide(db, { ...user, collegeId: body.collegeId, roles: ["MANAGEMENT"] }, body.id, body.action, remark) });
  } catch (err) {
    return failure(err, "management/event-requests PATCH");
  }
}
