export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { listHostelIssues } from "@/lib/hostel/issues";

export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request, ["WARDEN", "DEPUTY_CHIEF_WARDEN"]);
    const issues = await listHostelIssues(db, locationId, actor);
    return NextResponse.json({ issues });
  } catch (err) {
    return hostelError(err, "hostel/issues GET");
  }
}
