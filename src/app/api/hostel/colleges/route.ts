export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { hostelCollegesOfLocation } from "@/lib/hostel/enabled";

// The colleges of the location (for the college picker).
export async function GET(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request);
    const colleges = (await hostelCollegesOfLocation(db, locationId)).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ colleges });
  } catch (err) { return hostelError(err, "hostel/colleges GET"); }
}
