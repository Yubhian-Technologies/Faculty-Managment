export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { ensureOfficeFacultyUnit, officeFacultyUnit } from "@/lib/functionalUnits/officeFaculty";
import { unitView } from "@/lib/functionalUnits/server";
import { UnitError } from "@/lib/functionalUnits/rules";

// My Unit > Faculty (lib/functionalUnits/officeFaculty.ts): the faculty lent to an office unit, for its head.
// GET ?unit=<office unit>: the college Functional Unit behind it (null = none yet) with its members and waiting requests.
// POST {unit}: makes that unit (the head = the caller) so they can request faculty; requests then go through
// /api/college/functional-units/[unitId] like any unit's.
const officeOf = (raw: unknown) => {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (!v || v.length > 80) throw new UnitError("Select the unit.");
  return v;
};

export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const unit = await officeFacultyUnit(db, actor, officeOf(new URL(request.url).searchParams.get("unit")));
    return NextResponse.json(unit ? await unitView(db, actor, unit.id) : { unit: null });
  } catch (err) {
    return failure(err, "college/office-units/faculty GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const unit = await ensureOfficeFacultyUnit(db, actor, officeOf((await readJson(request)).unit));
    return NextResponse.json({ unit }, { status: 201 });
  } catch (err) {
    return failure(err, "college/office-units/faculty POST");
  }
}
