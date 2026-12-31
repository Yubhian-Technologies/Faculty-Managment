export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { isCollegeLeader, listUnits, peopleOptions, searchPeopleListed } from "@/lib/functionalUnits/server";
import { UnitError } from "@/lib/functionalUnits/rules";

// The member picker for a unit head: faculty / students / supporting staff of every college of the campus (a college
// unit, `unitId`: its own college only). Only someone who heads a unit, or a college's Principal / College Admin.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    if (!isCollegeLeader(actor) && (await listUnits(db, actor)).length === 0) throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
    const u = new URL(request.url);
    const p = (k: string) => u.searchParams.get(k);
    if (p("options") === "1") return NextResponse.json(await peopleOptions(db, actor, p("kind"), p("unitId")));
    return NextResponse.json(await searchPeopleListed(db, actor, { kind: p("kind"), q: p("q"), collegeId: p("collegeId"), department: p("department"), year: p("year"), section: p("section"), unitId: p("unitId") }));
  } catch (err) {
    return failure(err, "college/functional-units/people GET");
  }
}
