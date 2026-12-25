export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireUnitAdministration, failure, readJson } from "@/lib/functionalUnits/http";
import { unitAction, viewUnit } from "@/lib/functionalUnits/actions";

// One unit for the campus Administration: members, sub-units, requests waiting; actions in lib/functionalUnits/actions.ts.
export async function GET(request: Request, { params }: { params: Promise<{ unitId: string }> }) {
  try {
    const { db, actor } = await requireUnitAdministration();
    const part = new URL(request.url).searchParams.get("part");
    return NextResponse.json(await viewUnit(db, actor, (await params).unitId, part));
  } catch (err) {
    return failure(err, "location/functional-units/[unitId] GET");
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ unitId: string }> }) {
  try {
    const { db, actor } = await requireUnitAdministration();
    return NextResponse.json(await unitAction(db, actor, (await params).unitId, await readJson(request)));
  } catch (err) {
    return failure(err, "location/functional-units/[unitId] POST");
  }
}
