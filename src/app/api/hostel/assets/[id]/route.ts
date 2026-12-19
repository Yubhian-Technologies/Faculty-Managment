export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { updateAsset } from "@/lib/hostel/assets";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const asset = await updateAsset(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ asset });
  } catch (err) {
    return hostelError(err, "hostel/assets/[id] PATCH");
  }
}
