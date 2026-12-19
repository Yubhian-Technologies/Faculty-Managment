export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createAssetsBatch, listAssetsAndRequests } from "@/lib/hostel/assets";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const blockId = new URL(request.url).searchParams.get("blockId") || undefined;
    const data = await listAssetsAndRequests(db, locationId, actor, blockId);
    return NextResponse.json(data);
  } catch (err) {
    return hostelError(err, "hostel/assets GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const assets = await createAssetsBatch(db, locationId, actor, body, Date.now());
    return NextResponse.json({ asset: assets[0], assets }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/assets POST");
  }
}
