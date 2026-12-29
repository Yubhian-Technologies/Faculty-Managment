export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, authenticate, failure } from "@/lib/certifications/http";
import { listDepartmentRequests } from "@/lib/certifications/service";
import { isWorkingAsHod } from "@/lib/roles/workingAsHod";

// HOD-only: every certificate request filed by a student in their own
// department(s), bucketed per section into in-progress vs completed - not
// the generic ANY_CERTIFICATE_ACTOR_ROLE list, since this is a
// department-wide view rather than "can act on this one request".
export async function GET(request: Request) {
  try {
    const session = await authenticate("HOD");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const { rows, requests } = await listDepartmentRequests(db, user, isWorkingAsHod(new URL(request.url)));
    return NextResponse.json({ rows, requests });
  } catch (err) {
    return failure(err, "certificate-requests/overview GET");
  }
}
