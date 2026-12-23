export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { decideUnitPermission } from "@/lib/functionalUnits/inbox";

// The unit head approves / rejects a member's short permission - in the member's college.
export async function POST(request: Request, { params }: { params: Promise<{ collegeId: string; id: string }> }) {
  try {
    const { db, actor } = await requireUnitStaff();
    const { collegeId, id } = await params;
    await decideUnitPermission(db, actor, collegeId, id, await readJson(request));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/functional-units/permissions/[collegeId]/[id] POST");
  }
}
