export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, isId, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { UnitError } from "@/lib/functionalUnits/rules";
import { removeSong, saveSong } from "@/lib/songs/server";

type Ctx = { params: Promise<{ id: string }> };

const songId = async (params: Ctx["params"]) => {
  const { id } = await params;
  if (!isId(id)) throw new UnitError("Song not found. It may have been deleted.", 404, "NOT_FOUND");
  return id;
};

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json({ song: await saveSong(db, actor, await readJson(request), await songId(params)) });
  } catch (err) {
    return failure(err, "college/songs/[id] PATCH");
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { db, actor } = await requireUnitStaff();
    await removeSong(db, actor, await songId(params));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/songs/[id] DELETE");
  }
}
