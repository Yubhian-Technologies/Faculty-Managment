export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { setBlockActive, updateBlock } from "@/lib/hostel/server";

type Ctx = { params: Promise<{ id: string }> };

// { name?, area?, floors?, collegeIds?, active?, geofence? } - Administration only.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const now = Date.now();
    if (body.name !== undefined || body.area !== undefined || body.floors !== undefined || body.collegeIds !== undefined || body.geofence !== undefined) {
      await updateBlock(db, locationId, id, body, now);
    }
    if (typeof body.active === "boolean") await setBlockActive(db, locationId, id, body.active, now);
    return NextResponse.json({ ok: true });
  } catch (err) { return hostelError(err, "hostel/blocks/[id] PATCH"); }
}
