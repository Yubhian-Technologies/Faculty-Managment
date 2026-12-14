export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";

// The colleges of the location (for the college picker).
export async function GET(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request);
    const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
    const colleges = snap.docs.map((d) => ({ id: d.id, name: (d.data() as { name?: string }).name ?? d.id })).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ colleges });
  } catch (err) { return hostelError(err, "hostel/colleges GET"); }
}
