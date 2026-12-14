export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { endCaretakerLeave } from "@/lib/hostel/caretakers";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN"]);
    const { id } = await params;
    await endCaretakerLeave(db, locationId, actor, id, Date.now());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return hostelError(err, "hostel/caretakers/leaves/[id] PATCH");
  }
}
