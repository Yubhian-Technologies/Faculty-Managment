export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { listSongs, saveSong } from "@/lib/songs/server";

// The campus song list: every college staff login reads it (to add songs to an event); only the song desk changes it.
export async function GET() {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json(await listSongs(db, actor));
  } catch (err) {
    return failure(err, "college/songs GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json({ song: await saveSong(db, actor, await readJson(request)) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/songs POST");
  }
}
