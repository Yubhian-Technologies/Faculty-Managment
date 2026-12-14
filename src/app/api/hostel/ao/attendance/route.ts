export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { aoContext, hostelError } from "@/lib/hostel/http";
import { getCollegeHostelAttendance } from "@/lib/hostel/attendance";

// College AO (HOSTEL login): daily hostel attendance strictly for this college's hostel students.
export async function GET(request: Request) {
  try {
    const { db, locationId, collegeId } = await aoContext();
    const date = new URL(request.url).searchParams.get("date");
    const data = await getCollegeHostelAttendance(db, locationId, collegeId, date);
    return NextResponse.json(data);
  } catch (err) {
    return hostelError(err, "hostel/ao/attendance GET");
  }
}
