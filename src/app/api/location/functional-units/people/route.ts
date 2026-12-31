export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireUnitAdministration, failure } from "@/lib/functionalUnits/http";
import { peopleOptions, searchPeopleListed } from "@/lib/functionalUnits/server";

// Faculty (Employee ID / name) or students (Regd. No) of every college of the campus, for naming a head or a member.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitAdministration();
    const u = new URL(request.url);
    if (u.searchParams.get("options") === "1") return NextResponse.json(await peopleOptions(db, actor, u.searchParams.get("kind")));
    const p = (k: string) => u.searchParams.get(k);
    return NextResponse.json(await searchPeopleListed(db, actor, { kind: p("kind"), q: p("q"), collegeId: p("collegeId"), department: p("department"), year: p("year"), section: p("section") }));
  } catch (err) {
    return failure(err, "location/functional-units/people GET");
  }
}
