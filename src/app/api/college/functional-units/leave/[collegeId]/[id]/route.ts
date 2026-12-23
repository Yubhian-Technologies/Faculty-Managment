export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { decideUnitLeave } from "@/lib/functionalUnits/inbox";

// The unit head approves / rejects (or, for "Other", forwards to the Principal) a member's leave - in the member's college.
export async function POST(request: Request, { params }: { params: Promise<{ collegeId: string; id: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    const { collegeId, id } = await params;
    const r = await decideUnitLeave(db, actor, collegeId, id, await readJson(request));
    return NextResponse.json(r.body, { status: r.status });
  } catch (err) {
    return failure(err, "college/functional-units/leave/[collegeId]/[id] POST");
  }
}
