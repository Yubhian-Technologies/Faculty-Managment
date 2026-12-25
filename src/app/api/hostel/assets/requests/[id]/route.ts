export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { decideAssetRequest } from "@/lib/hostel/assets";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as { action?: string; reviewNote?: string };
    if (body.action !== "APPROVE" && body.action !== "REJECT" && body.action !== "FULFILL" && body.action !== "CANCEL") {
      throw new HostelRefused("BAD_INPUT", "Invalid action.", 400);
    }
    const updated = await decideAssetRequest(db, locationId, actor, id, { action: body.action, reviewNote: body.reviewNote }, Date.now());
    return NextResponse.json({ request: updated });
  } catch (err) {
    return hostelError(err, "hostel/assets/requests/[id] PATCH");
  }
}
