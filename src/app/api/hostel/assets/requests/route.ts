export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createAssetRequestsBatch } from "@/lib/hostel/assets";

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const requests = await createAssetRequestsBatch(db, locationId, actor, body, Date.now());
    return NextResponse.json({ request: requests[0], requests }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/assets/requests POST");
  }
}
