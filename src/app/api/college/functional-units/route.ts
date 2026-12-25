export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { collegeView, listUnits } from "@/lib/functionalUnits/server";

// ?view=mine (default): the units this login heads (and their sub-units).
// ?view=exists: { exists, headed } for the "Working as" switcher (headed = the active units this login heads itself).
// ?view=college: HOD / Principal / VP - requests waiting for them, and who of their college is in which unit.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const view = new URL(request.url).searchParams.get("view");
    if (view === "college") return NextResponse.json(await collegeView(db, actor));
    // The "Working as" switcher's "does this login head a unit?" check (the Unit Head context).
    if (view === "exists") {
      const units = (await listUnits(db, actor)).filter((u) => u.active);
      const headed = units.filter((u) => actor.kind === "STAFF" && u.head?.uid === actor.uid && u.head.collegeId === actor.collegeId).map((u) => ({ id: u.id, name: u.name, sub: !!u.parentId }));
      return NextResponse.json({ exists: units.length > 0, headed });
    }
    return NextResponse.json({ units: await listUnits(db, actor) });
  } catch (err) {
    return failure(err, "college/functional-units GET");
  }
}
