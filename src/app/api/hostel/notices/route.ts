export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createHostelNotice, listHostelNotices } from "@/lib/hostel/communications";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const notices = await listHostelNotices(db, locationId, actor);
    return NextResponse.json({ notices });
  } catch (err) {
    return hostelError(err, "hostel/notices GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const notice = await createHostelNotice(db, locationId, actor, body, Date.now());
    return NextResponse.json({ notice }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/notices POST");
  }
}
