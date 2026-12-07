export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, hodDepartment, pagingFrom, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { createMeeting, listMeetings, pageSize } from "@/lib/meetings/server";

// GET  /api/college/meetings?scope=inbox|mine|participating|coordinating|college[&status=][&departmentId=][&limit=][&cursor=]
//      -> { items: Meeting[], nextCursor: string | null }. The scope decides who may ask (403 otherwise) and always
//      narrows to the caller, so the list can't be widened from the client.
// POST /api/college/meetings (HOD) { departmentId?, typeId, title, purpose?, date, startTime, endTime?, mode, venue | link, extra?, agenda[] }
//      -> 201 { meeting }. Principal and Vice Principal are notified.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER");
    const db = getAdminDb();
    const actor = await actorFrom(db, session, session.collegeId);
    const q = new URL(request.url).searchParams;
    const paging = pagingFrom(request.url);
    const page = await listMeetings(
      db, session.collegeId, actor,
      { scope: q.get("scope") ?? "", status: q.get("status") ?? undefined, departmentId: q.get("departmentId") ?? undefined },
      { limit: pageSize(paging.limit), cursor: paging.cursor },
    );
    return NextResponse.json(page);
  } catch (err) {
    return failure("meetings GET", err);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();
    const body = await readBody(request);
    const actor = await actorFrom(db, session, session.collegeId);
    const dept = await hodDepartment(db, session.collegeId, session.uid, body.departmentId);
    const outcome = await createMeeting(db, session.collegeId, actor, dept, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data }, { status: 201 });
  } catch (err) {
    return failure("meetings POST", err);
  }
}
