export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { updateHostelIssueStatus } from "@/lib/hostel/issues";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const issue = await updateHostelIssueStatus(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ issue });
  } catch (err) {
    return hostelError(err, "hostel/issues/[id] PATCH");
  }
}
