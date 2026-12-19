export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { deleteHostelRule, updateHostelRule } from "@/lib/hostel/communications";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const rule = await updateHostelRule(db, locationId, actor, id, body, Date.now());
    return NextResponse.json({ rule });
  } catch (err) {
    return hostelError(err, "hostel/rules/[id] PATCH");
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const { id } = await params;
    await deleteHostelRule(db, locationId, actor, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return hostelError(err, "hostel/rules/[id] DELETE");
  }
}
