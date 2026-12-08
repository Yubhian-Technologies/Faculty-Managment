export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import type { Actor } from "@/lib/meetings/access";
import { failure, pagingFrom } from "@/lib/meetings/http";
import { listMeetings, MeetingError, pageSize } from "@/lib/meetings/server";

// GET /api/management/meetings?collegeId=[&status=][&departmentId=][&limit=][&cursor=] (Management, READ ONLY)
//   -> { items: Meeting[], nextCursor }  - one college's meeting history. Always one college at a time, never a
//   cross-college query. There is no write route for Management.

export async function GET(request: Request) {
  try {
    const session = await requireManagement();
    const q = new URL(request.url).searchParams;
    const collegeId = (q.get("collegeId") ?? "").trim();
    if (!collegeId) throw new MeetingError(400, "Select a college.", "INVALID");
    const db = getAdminDb();
    if (!(await db.collection("colleges").doc(collegeId).get()).exists) throw new MeetingError(404, "College not found. It may have been deleted.", "NOT_FOUND");
    const actor: Actor = { uid: session.uid, name: "Management", role: "MANAGEMENT", departmentIds: [] };
    const paging = pagingFrom(request.url);
    const page = await listMeetings(
      db, collegeId, actor,
      { scope: "college", status: q.get("status") ?? undefined, departmentId: q.get("departmentId") ?? undefined },
      { limit: pageSize(paging.limit), cursor: paging.cursor },
    );
    return NextResponse.json(page);
  } catch (err) {
    return failure("management/meetings GET", err);
  }
}
