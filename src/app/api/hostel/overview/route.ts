export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { listAllotments, summarize } from "@/lib/hostel/server";

// Block cards with rooms / beds / occupied. A Warden gets only their blocks.
export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    let blocks = await summarize(db, locationId);
    if (actor.role === "WARDEN") blocks = blocks.filter((b) => b.wardenUids.includes(actor.uid));
    const allotted = (await listAllotments(db, locationId)).filter((a) => blocks.some((b) => b.id === a.blockId));
    const byCollege: Record<string, number> = {};
    for (const a of allotted) byCollege[a.collegeId] = (byCollege[a.collegeId] ?? 0) + 1;
    return NextResponse.json({
      blocks, byCollege,
      totals: { blocks: blocks.length, rooms: blocks.reduce((n, b) => n + b.rooms, 0), beds: blocks.reduce((n, b) => n + b.beds, 0), occupied: blocks.reduce((n, b) => n + b.occupied, 0) },
    });
  } catch (err) { return hostelError(err, "hostel/overview GET"); }
}
