export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createRepMeeting, listRepMeetings } from "@/lib/hostel/meetings";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const meetings = await listRepMeetings(db, locationId, actor);
    return NextResponse.json({ meetings });
  } catch (err) {
    return hostelError(err, "hostel/rep-meetings GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const meeting = await createRepMeeting(db, locationId, actor, body, Date.now());
    return NextResponse.json({ meeting }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/rep-meetings POST");
  }
}
