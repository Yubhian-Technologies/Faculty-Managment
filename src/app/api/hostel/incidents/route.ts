export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createHostelIncident, listHostelIncidents } from "@/lib/hostel/incidents";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const sp = new URL(request.url).searchParams;
    const incidents = await listHostelIncidents(db, locationId, actor, {
      date: sp.get("date"),
      blockId: sp.get("blockId"),
      status: sp.get("status"),
    });
    return NextResponse.json({ incidents });
  } catch (err) {
    return hostelError(err, "hostel/incidents GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const incident = await createHostelIncident(db, locationId, actor, body, Date.now());
    return NextResponse.json({ incident }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/incidents POST");
  }
}
