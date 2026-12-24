export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { UnitError } from "@/lib/functionalUnits/rules";
import { cancelUnitWork, markUnitWork } from "@/lib/functionalUnits/unitWork";

// { action: "MARK", marks: { [studentKey]: "PRESENT" | "ABSENT" }, version } - the unit's attendance for it;
// { action: "CANCEL" } - before the day (or on the day while nobody is marked).
export async function POST(request: Request, { params }: { params: Promise<{ workId: string }> }) {
  try {
    const { workId } = await params;
    const { db, actor } = await requireUnitStaff();
    const body = await readJson(request);
    if (body.action === "MARK") return NextResponse.json({ work: await markUnitWork(db, actor, workId, body) });
    if (body.action === "CANCEL") return NextResponse.json({ work: await cancelUnitWork(db, actor, workId) });
    throw new UnitError("Choose what to do.");
  } catch (err) {
    return failure(err, "college/functional-units/student-work/[workId] POST");
  }
}
