export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createCaretaker, listCaretakers } from "@/lib/hostel/caretakers";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const blockId = new URL(request.url).searchParams.get("blockId") || undefined;
    const caretakers = await listCaretakers(db, locationId, actor, blockId);
    return NextResponse.json({ caretakers });
  } catch (err) {
    return hostelError(err, "hostel/caretakers GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const caretaker = await createCaretaker(db, locationId, actor, body, Date.now());
    return NextResponse.json({ caretaker }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/caretakers POST");
  }
}
