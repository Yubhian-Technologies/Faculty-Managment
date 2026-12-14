export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { canBuildHostel } from "@/lib/hostel/rules";
import { createBlock, listBlocks } from "@/lib/hostel/server";

// A Warden sees only the blocks given to them; everyone else sees every block of the location.
export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const blocks = await listBlocks(db, locationId);
    return NextResponse.json({ blocks: actor.role === "WARDEN" ? blocks.filter((b) => b.wardenUids.includes(actor.uid)) : blocks });
  } catch (err) { return hostelError(err, "hostel/blocks GET"); }
}

// { name, code, gender: BOYS | GIRLS, floors } - Administration builds the hostel.
export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["ADMINISTRATION", "SUPER_ADMIN"]);
    if (!canBuildHostel(actor.role)) throw new Error("UNAUTHORIZED");
    const block = await createBlock(db, locationId, ((await readJsonBody(request)) ?? {}) as Record<string, unknown>, Date.now());
    return NextResponse.json({ block }, { status: 201 });
  } catch (err) { return hostelError(err, "hostel/blocks POST"); }
}
