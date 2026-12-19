export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { createHostelRule, listHostelRules } from "@/lib/hostel/communications";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const rules = await listHostelRules(db, locationId, actor);
    return NextResponse.json({ rules });
  } catch (err) {
    return hostelError(err, "hostel/rules GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const rule = await createHostelRule(db, locationId, actor, body, Date.now());
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    return hostelError(err, "hostel/rules POST");
  }
}
