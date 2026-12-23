export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { decideUnitForgot } from "@/lib/functionalUnits/forgotCheckOut";

// The unit head accepts / rejects a member's Forgot Check-Out reason - in the member's college.
export async function POST(request: Request, { params }: { params: Promise<{ collegeId: string; id: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    const { collegeId, id } = await params;
    await decideUnitForgot(db, actor, collegeId, id, await readJson(request));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/functional-units/forgot-check-out/[collegeId]/[id] POST");
  }
}
