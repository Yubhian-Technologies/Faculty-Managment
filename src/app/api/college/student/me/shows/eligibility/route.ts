export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadOwnTheatreStudent, theatreError } from "@/lib/theatre/http";

// Whether the signed-in student can use Movie Shows at all (a hosteller with a gender on record). Only the menu uses this.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const own = await loadOwnTheatreStudent(getAdminDb(), session.collegeId, session.uid);
    return NextResponse.json({ eligible: own.ok && own.eligibility.ok });
  } catch (err) {
    return theatreError(err, "college/student/me/shows/eligibility GET");
  }
}
