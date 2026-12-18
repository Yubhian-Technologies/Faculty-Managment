export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createTempAllocation, listTempAllocations } from "@/lib/hostel/tempAllocations";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const allocations = await listTempAllocations(db, locationId, actor);
    return NextResponse.json({ allocations });
  } catch (err) {
    return hostelError(err, "hostel/temp-allocations GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const allocation = await createTempAllocation(db, locationId, actor, body, Date.now());
    return NextResponse.json({ allocation }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/temp-allocations POST");
  }
}
