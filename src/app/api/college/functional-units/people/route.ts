export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { listUnits, peopleOptions, searchPeopleListed } from "@/lib/functionalUnits/server";
import { UnitError } from "@/lib/functionalUnits/rules";

// The member picker for a unit head: faculty / students of every college of the campus. Only someone who heads a unit.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    if ((await listUnits(db, actor)).length === 0) throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
    const u = new URL(request.url);
    if (u.searchParams.get("options") === "1") return NextResponse.json(await peopleOptions(db, actor, u.searchParams.get("kind")));
    const p = (k: string) => u.searchParams.get(k);
    return NextResponse.json(await searchPeopleListed(db, actor, { kind: p("kind"), q: p("q"), collegeId: p("collegeId"), department: p("department"), year: p("year"), section: p("section") }));
  } catch (err) {
    return failure(err, "college/functional-units/people GET");
  }
}
