export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { unitRegularizationInbox } from "@/lib/functionalUnits/regularizations";

// The unit head's attendance regularizations: members' days not checked in / out sent to them (in each member's own
// college), with each college's leave types. ?unit= narrows to one unit (+ its sub-units).
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const unit = new URL(request.url).searchParams.get("unit");
    return NextResponse.json(await unitRegularizationInbox(db, actor, unit));
  } catch (err) {
    return failure(err, "college/functional-units/regularizations GET");
  }
}
