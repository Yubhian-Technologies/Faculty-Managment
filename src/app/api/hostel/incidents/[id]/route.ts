export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { HOSTEL_HEAD_ROLES, hostelContext, hostelError } from "@/lib/hostel/http";
import { respondHostelIncident, updateHostelIncident } from "@/lib/hostel/incidents";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const incident = actor.role === "DEPUTY_CHIEF_WARDEN" && body.mode !== "respond"
      ? await updateHostelIncident(db, locationId, actor, id, body, Date.now())
      : await respondHostelIncident(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ incident });
  } catch (err) {
    return hostelError(err, "hostel/incidents/[id] PATCH");
  }
}
