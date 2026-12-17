export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { aoContext, hostelError } from "@/lib/hostel/http";
import { getCollegeHostelOverview } from "@/lib/hostel/server";

// Principal / Vice Principal (and College Admin, whose session role is normalized to PRINCIPAL) view of their college's hostel students.
export async function GET() {
  try {
    const { db, locationId, collegeId } = await aoContext(["PRINCIPAL", "VICE_PRINCIPAL", "HOSTEL", "SUPER_ADMIN"]);
    return NextResponse.json(await getCollegeHostelOverview(db, locationId, collegeId));
  } catch (err) {
    return hostelError(err, "college/hostel-students GET");
  }
}
