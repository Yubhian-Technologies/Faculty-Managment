export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import type { Actor } from "@/lib/meetings/access";
import { ctxNow, failure } from "@/lib/meetings/http";
import { getMeetingDetail, MeetingError } from "@/lib/meetings/server";

// GET /api/management/meetings/[id]?collegeId= (Management, READ ONLY) -> { meeting, record, actions[], can, config }
// `can` is all false for Management: it can read a meeting but never act on it.

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireManagement();
    const { id } = await params;
    const collegeId = (new URL(request.url).searchParams.get("collegeId") ?? "").trim();
    if (!collegeId) throw new MeetingError(400, "Select a college.", "INVALID");
    const actor: Actor = { uid: session.uid, name: "Management", role: "MANAGEMENT", departmentIds: [] };
    return NextResponse.json(await getMeetingDetail(getAdminDb(), collegeId, actor, id, ctxNow()));
  } catch (err) {
    return failure("management/meetings/[id] GET", err);
  }
}
