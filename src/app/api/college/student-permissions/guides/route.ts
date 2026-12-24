export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { authenticate, failure } from "@/lib/http/collegeRoute";
import { listGuides } from "@/lib/studentPermissions/guide";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";

// The faculty a request can be done under ("Faculty Guide"). Name and department only - students call this.
export async function GET() {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE);
    return NextResponse.json({ faculty: await listGuides(getAdminDb(), session.collegeId) });
  } catch (err) {
    return failure(err, "college/student-permissions/guides GET");
  }
}
