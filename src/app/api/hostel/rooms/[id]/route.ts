export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { updateRoom } from "@/lib/hostel/server";

type Ctx = { params: Promise<{ id: string }> };

// { roomNo?, ac?, beds?, active? } - Administration only.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const { id } = await params;
    const roomId = await updateRoom(db, locationId, id, ((await readJsonBody(request)) ?? {}) as Record<string, unknown>);
    return NextResponse.json({ ok: true, roomId });
  } catch (err) { return hostelError(err, "hostel/rooms/[id] PATCH"); }
}
