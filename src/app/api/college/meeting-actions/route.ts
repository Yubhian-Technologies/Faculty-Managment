export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { failure, pagingFrom } from "@/lib/meetings/http";
import { listMyActions, pageSize } from "@/lib/meetings/server";

// GET /api/college/meeting-actions?state=open|submitted|done|all[&limit=][&cursor=]
//   -> { items: MeetingAction[], nextCursor }  - the caller's OWN action items (always filtered by their login),
//   by deadline. open = ASSIGNED or RETURNED (work to do), submitted = waiting for review, done = accepted.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const paging = pagingFrom(request.url);
    const state = new URL(request.url).searchParams.get("state") ?? "open";
    const page = await listMyActions(getAdminDb(), session.collegeId, session.uid, state, { limit: pageSize(paging.limit), cursor: paging.cursor });
    return NextResponse.json(page);
  } catch (err) {
    return failure("meeting-actions GET", err);
  }
}
