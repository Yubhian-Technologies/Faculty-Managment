export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorFrom, ctxNow, failure, hodDepartment, pagingFrom, readBody } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { createLeadershipMeeting, createMeeting, listMeetings, meetingAttention, pageSize } from "@/lib/meetings/server";

// GET  /api/college/meetings?scope=attention -> { requests, proposals, toReview, minutesDue, myActions, myActionsLate }
// GET  /api/college/meetings?scope=inbox|mine|participating|coordinating|college[&status=][&departmentId=][&limit=][&cursor=]
//      -> { items: Meeting[], nextCursor: string | null }. The scope decides who may ask (403 otherwise) and always
//      narrows to the caller, so the list can't be widened from the client.
// POST /api/college/meetings (HOD) { departmentId?, typeId, title, purpose?, date, startTime, endTime?, mode, venue | link, extra?, agenda[] }
//      -> 201 { meeting }. Principal and Vice Principal are notified.
// POST /api/college/meetings (Principal / VP) { asLeadership: true, typeId, title, ... } -> 201 { meeting }: a meeting they call
//      themselves (no approval; Accepted), planned next with HODs and faculty of any department.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "PANEL_MEMBER");
    const db = getAdminDb();
    const actor = await actorFrom(db, session, session.collegeId);
    const q = new URL(request.url).searchParams;
    // The dashboards' "Needs Your Attention" counts for this person (see meetingAttention).
    if (q.get("scope") === "attention") return NextResponse.json(await meetingAttention(db, session.collegeId, actor, ctxNow()));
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
    const body = await readBody(request);
    const db = getAdminDb();
    if (body.asLeadership === true) {
      const lead = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
      const actor = await actorFrom(db, lead, lead.collegeId);
      const outcome = await createLeadershipMeeting(db, lead.collegeId, actor, body, ctxNow());
      await publish(db, lead.collegeId, actor, outcome);
      return NextResponse.json({ meeting: outcome.data }, { status: 201 });
    }
    const session = await requireCollegeMember("HOD");
    const actor = await actorFrom(db, session, session.collegeId);
    const dept = await hodDepartment(db, session.collegeId, session.uid, body.departmentId);
    const outcome = await createMeeting(db, session.collegeId, actor, dept, body, ctxNow());
    await publish(db, session.collegeId, actor, outcome);
    return NextResponse.json({ meeting: outcome.data }, { status: 201 });
  } catch (err) {
    return failure("meetings POST", err);
  }
}
