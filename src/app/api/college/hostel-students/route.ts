export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { buildCollegeHostelView } from "@/lib/hostel/collegeView";
import { aoContext, hostelError } from "@/lib/hostel/http";

// Principal / Vice Principal (and College Admin, whose session role is normalized to PRINCIPAL) view of their college's hostel students.
export async function GET(request: Request) {
  try {
    const { db, locationId, collegeId, session } = await aoContext(["PRINCIPAL", "VICE_PRINCIPAL", "HOSTEL", "SUPER_ADMIN"]);
    const sp = new URL(request.url).searchParams;
    return NextResponse.json(
      await buildCollegeHostelView(db, locationId, collegeId, sp, {
        includeIssues: false,
        allottedTabName: "allotted",
        viewerRole: session.role,
      }),
    );
  } catch (err) {
    return hostelError(err, "college/hostel-students GET");
  }
}
