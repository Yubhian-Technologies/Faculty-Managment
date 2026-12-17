export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { hostelEnabledForCollege, hostelEnabledForLocation } from "@/lib/hostel/enabled";

// Is hostel switched on for the signed-in person's college (or location)? The menus use this to hide hostel entries.
export async function GET() {
  const session = await verifySession();
  if (!session) return NextResponse.json({ enabled: false });
  try {
    const db = getAdminDb();
    const enabled = session.collegeId
      ? await hostelEnabledForCollege(db, session.collegeId)
      : await hostelEnabledForLocation(db, session.locationId);
    return NextResponse.json({ enabled });
  } catch (err) {
    console.error("[hostel/enabled GET]", err);
    return NextResponse.json({ enabled: false });
  }
}
