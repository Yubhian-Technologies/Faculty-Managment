export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { updateCaretaker } from "@/lib/hostel/caretakers";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const caretaker = await updateCaretaker(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ caretaker });
  } catch (err) {
    return hostelError(err, "hostel/caretakers/[id] PATCH");
  }
}
