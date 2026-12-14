export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { aoContext, hostelError } from "@/lib/hostel/http";
import { listCollegeHostelIncidents } from "@/lib/hostel/incidents";

// Principal, Vice Principal, College Admin, and Hostel AO view of daily hostel incident reports for their own college's students.
export async function GET(request: Request) {
  try {
    const { db, locationId, collegeId } = await aoContext(["PRINCIPAL", "VICE_PRINCIPAL", "HOSTEL", "SUPER_ADMIN"]);
    const sp = new URL(request.url).searchParams;
    const incidents = await listCollegeHostelIncidents(db, locationId, collegeId, {
      date: sp.get("date"),
      blockId: sp.get("blockId"),
      status: sp.get("status"),
    });
    return NextResponse.json({ incidents });
  } catch (err) {
    return hostelError(err, "college/hostel-incidents GET");
  }
}
