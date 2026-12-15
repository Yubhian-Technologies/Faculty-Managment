export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { updateHostelIncident } from "@/lib/hostel/incidents";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const incident = await updateHostelIncident(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ incident });
  } catch (err) {
    return hostelError(err, "hostel/incidents/[id] PATCH");
  }
}
