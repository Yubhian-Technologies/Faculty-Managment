export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { buildCollegeHostelView } from "@/lib/hostel/collegeView";
import { aoContext, hostelError } from "@/lib/hostel/http";

// The college AO (HOSTEL login): college-scoped hostel residents, block occupancy, wardens/reps, incidents, issues, and schedule.
export async function GET(request: Request) {
  try {
    const { db, locationId, collegeId, session } = await aoContext();
    const sp = new URL(request.url).searchParams;
    return NextResponse.json(
      await buildCollegeHostelView(db, locationId, collegeId, sp, {
        includeIssues: true,
        allottedTabName: "students",
        viewerRole: session.role,
      }),
    );
  } catch (err) {
    return hostelError(err, "hostel/ao GET");
  }
}
