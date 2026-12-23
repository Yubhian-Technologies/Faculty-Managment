export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { giveUnitWork, listUnitWork } from "@/lib/functionalUnits/unitWork";

// Unit Permission (students working at the unit during class periods), for the unit's head / the parent unit's head.
// GET ?unit=<unitId> -> { works }; POST { unitId, date, periods: "ALL" | number[], reason, memberIds } -> { work }.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const unitId = new URL(request.url).searchParams.get("unit") ?? "";
    return NextResponse.json({ works: await listUnitWork(db, actor, unitId) });
  } catch (err) {
    return failure(err, "college/functional-units/student-work GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json({ work: await giveUnitWork(db, actor, await readJson(request)) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/functional-units/student-work POST");
  }
}
