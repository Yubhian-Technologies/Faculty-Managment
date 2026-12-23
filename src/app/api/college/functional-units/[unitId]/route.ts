export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { unitAction, viewUnit } from "@/lib/functionalUnits/actions";

// One unit for its head (or the parent unit's head): members, sub-units, requests (?part=roster: the workspace roster with today's attendance); actions in lib/functionalUnits/actions.ts.
export async function GET(request: Request, { params }: { params: Promise<{ unitId: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    const q = new URL(request.url).searchParams;
    return NextResponse.json(await viewUnit(db, actor, (await params).unitId, q.get("part"), q.get("date")));
  } catch (err) {
    return failure(err, "college/functional-units/[unitId] GET");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ unitId: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json(await unitAction(db, actor, (await params).unitId, await readJson(request)));
  } catch (err) {
    return failure(err, "college/functional-units/[unitId] POST");
  }
}
