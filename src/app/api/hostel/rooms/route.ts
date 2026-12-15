export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused, roomNumbersForFloor } from "@/lib/hostel/rules";
import { addRooms, bulkUpdateRooms, deleteRooms, listBlocks, listRooms } from "@/lib/hostel/server";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const blockId = new URL(request.url).searchParams.get("blockId") || undefined;
    if (actor.role === "WARDEN") {
      const mine = (await listBlocks(db, locationId)).filter((b) => b.wardenUids.includes(actor.uid)).map((b) => b.id);
      if (blockId && !mine.includes(blockId)) throw new HostelRefused("NO_ACCESS", "You can only work on the blocks assigned to you.", 403);
      const rooms = await listRooms(db, locationId, blockId);
      return NextResponse.json({ rooms: rooms.filter((r) => mine.includes(r.blockId)) });
    }
    return NextResponse.json({ rooms: await listRooms(db, locationId, blockId) });
  } catch (err) { return hostelError(err, "hostel/rooms GET"); }
}

// Either { blockId, rooms: [{ floor, roomNo, ac, beds }] } or a whole floor at once:
// { blockId, floorFill: { floor, count, ac, beds, start? } } (room numbers are made for you). Administration only.
export async function POST(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const body = ((await readJsonBody(request)) ?? {}) as { blockId?: string; rooms?: unknown[]; floorFill?: { floor?: number; count?: number; ac?: boolean; beds?: number; start?: number } };
    if (!body.blockId) throw new HostelRefused("BAD_INPUT", "Select a block.", 400);
    let rooms = body.rooms;
    if (body.floorFill) {
      const f = body.floorFill;
      const count = Number(f.count);
      if (!Number.isInteger(count) || count < 1 || count > 100) throw new HostelRefused("BAD_INPUT", "Enter how many rooms to add (1 to 100).", 400);
      rooms = roomNumbersForFloor(Number(f.floor), count, Number(f.start) || 1).map((roomNo) => ({ floor: f.floor, roomNo, ac: f.ac === true, beds: f.beds }));
    }
    const added = await addRooms(db, locationId, body.blockId, rooms ?? [], Date.now());
    return NextResponse.json({ added }, { status: 201 });
  } catch (err) { return hostelError(err, "hostel/rooms POST"); }
}

// { roomIds: string[], ac?, beds?, active? } - Administration only.
export async function PATCH(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const body = ((await readJsonBody(request)) ?? {}) as { roomIds?: unknown[]; ac?: boolean; beds?: number; active?: boolean };
    const roomIds = Array.isArray(body.roomIds) ? body.roomIds.map(String) : [];
    const updated = await bulkUpdateRooms(db, locationId, roomIds, body);
    return NextResponse.json({ updated });
  } catch (err) { return hostelError(err, "hostel/rooms PATCH"); }
}

// { roomIds: string[] } - Administration only.
export async function DELETE(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    const body = ((await readJsonBody(request)) ?? {}) as { roomIds?: unknown[] };
    const roomIds = Array.isArray(body.roomIds) ? body.roomIds.map(String) : [];
    const deleted = await deleteRooms(db, locationId, roomIds);
    return NextResponse.json({ deleted });
  } catch (err) { return hostelError(err, "hostel/rooms DELETE"); }
}
