export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { UnitError } from "@/lib/functionalUnits/rules";
import { keepsSongList } from "@/lib/songs/desk";
import { collegeView, createUnit, isCollegeLeader, listCollegeUnits, listUnits, officeSeatOptions, staffUnitNames } from "@/lib/functionalUnits/server";

// ?view=mine (default): the units this login heads (and their sub-units).
// ?view=exists: { exists, headed, songDesk } for the menu: headed = the active units this login heads itself (the
//   "Working as" switcher); songDesk = this login keeps the campus song list.
// ?view=college: HOD / Principal / VP - requests waiting for them, and who of their college is in which unit.
// ?view=collegeUnits: Principal / VP / College Admin - the college's own units (Exam Cell, Library ...), its office seats
//   and the staff unit names its supporting staff are filed under (for Add Unit).
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const view = new URL(request.url).searchParams.get("view");
    if (view === "college") return NextResponse.json(await collegeView(db, actor));
    if (view === "collegeUnits") {
      if (!isCollegeLeader(actor)) throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
      const [units, seats, staffUnits] = await Promise.all([listCollegeUnits(db, actor), officeSeatOptions(db, actor), staffUnitNames(db, actor.collegeId)]);
      return NextResponse.json({ units, seats, staffUnits });
    }
    // The "Working as" switcher's "does this login head a unit?" check (the Unit Head context).
    if (view === "exists") {
      const units = (await listUnits(db, actor)).filter((u) => u.active);
      const headed = units.filter((u) => actor.kind === "STAFF" && u.head?.uid === actor.uid && u.head.collegeId === actor.collegeId).map((u) => ({ id: u.id, name: u.name, sub: !!u.parentId, ...(u.collegeId ? { college: true } : {}) }));
      return NextResponse.json({ exists: units.length > 0, headed, songDesk: await keepsSongList(db, actor) });
    }
    return NextResponse.json({ units: await listUnits(db, actor) });
  } catch (err) {
    return failure(err, "college/functional-units GET");
  }
}

// The Principal / VP / College Admin makes an office a Functional Unit of the college (name, code, office seat, staff unit name).
export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    if (!isCollegeLeader(actor)) throw new UnitError("Only the college's Principal / College Admin creates college units.", 403, "FORBIDDEN");
    const body = await readJson(request);
    return NextResponse.json({ unit: await createUnit(db, actor, { name: body.name, code: body.code, seatId: body.seatId, staffUnit: body.staffUnit }) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/functional-units POST");
  }
}
