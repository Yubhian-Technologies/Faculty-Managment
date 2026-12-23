export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireUnitAdministration, failure, readJson } from "@/lib/functionalUnits/http";
import { createUnit, listUnits } from "@/lib/functionalUnits/server";

// Administration > Functional Units: every unit of the campus (lib/functionalUnits). Creates top units.
export async function GET() {
  try {
    const { db, actor } = await requireUnitAdministration();
    return NextResponse.json({ units: await listUnits(db, actor) });
  } catch (err) {
    return failure(err, "location/functional-units GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitAdministration();
    const body = await readJson(request);
    return NextResponse.json({ unit: await createUnit(db, actor, { name: body.name, code: body.code }) }, { status: 201 });
  } catch (err) {
    return failure(err, "location/functional-units POST");
  }
}
