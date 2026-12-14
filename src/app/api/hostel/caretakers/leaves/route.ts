export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { listCaretakerLeaves, recordCaretakerLeave } from "@/lib/hostel/caretakers";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const blockId = new URL(request.url).searchParams.get("blockId") || undefined;
    const leaves = await listCaretakerLeaves(db, locationId, actor, blockId);
    return NextResponse.json({ leaves });
  } catch (err) {
    return hostelError(err, "hostel/caretakers/leaves GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const leave = await recordCaretakerLeave(db, locationId, actor, body, Date.now());
    return NextResponse.json({ leave }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/caretakers/leaves POST");
  }
}
