export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { aoContext, hostelError } from "@/lib/hostel/http";
import { getCollegeHostelOverview } from "@/lib/hostel/server";

// The college AO (HOSTEL login): this college's students in the hostel, with block and room, and how full each block is.
export async function GET() {
  try {
    const { db, locationId, collegeId } = await aoContext();
    return NextResponse.json(await getCollegeHostelOverview(db, locationId, collegeId));
  } catch (err) {
    return hostelError(err, "hostel/ao GET");
  }
}
