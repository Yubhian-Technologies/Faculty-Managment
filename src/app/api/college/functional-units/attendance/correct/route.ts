export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { correctUnitAttendance } from "@/lib/functionalUnits/unitAttendance";

// The unit head corrects a member's day (check-in / check-out + reason) in the member's own college:
// { collegeId, uid, date, checkIn?, checkOut?, reason }.
export async function POST(request: Request) {
  try {
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json(await correctUnitAttendance(db, actor, await readJson(request)));
  } catch (err) {
    return failure(err, "college/functional-units/attendance/correct POST");
  }
}
