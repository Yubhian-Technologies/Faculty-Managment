export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { unitPermissionInbox } from "@/lib/functionalUnits/inbox";

// The unit head's permissions inbox: members' requests routed to them (in each member's own college). ?unit= narrows to one unit (+ its sub-units).
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const unit = new URL(request.url).searchParams.get("unit");
    return NextResponse.json({ permissions: await unitPermissionInbox(db, actor, unit) });
  } catch (err) {
    return failure(err, "college/functional-units/permissions GET");
  }
}
