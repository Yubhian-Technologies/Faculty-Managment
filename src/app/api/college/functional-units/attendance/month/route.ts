export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireUnitStaff } from "@/lib/functionalUnits/http";
import { unitMonth } from "@/lib/functionalUnits/unitAttendance";

// The unit head's month view: one row per member (faculty of any college of the campus), ?unit=&month=YYYY-MM.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    const q = new URL(request.url).searchParams;
    return NextResponse.json(await unitMonth(db, actor, q.get("unit") ?? "", q.get("month") ?? ""));
  } catch (err) {
    return failure(err, "college/functional-units/attendance/month GET");
  }
}
