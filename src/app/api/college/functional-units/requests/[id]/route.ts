export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, isId, readJson, requireUnitStaff } from "@/lib/functionalUnits/http";
import { decideRequest } from "@/lib/functionalUnits/server";
import { UnitError } from "@/lib/functionalUnits/rules";

// The person's HOD (first step), then their college's Principal / VP (faculty only) approve or reject a unit request.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!isId(id)) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
    const { db, actor } = await requireUnitStaff();
    return NextResponse.json({ request: await decideRequest(db, actor, id, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/functional-units/requests/[id] POST");
  }
}
