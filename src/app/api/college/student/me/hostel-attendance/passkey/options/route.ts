export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { PasskeyError, authenticationOptions } from "@/lib/attendance/passkeys";
import { deviceKindOf } from "@/lib/attendance/passkeyDevice";
import { hostelError, HOSTEL_OFF_MESSAGE } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
    const body = ((await readJsonBody(request)) ?? {}) as { touchPoints?: unknown; screenShort?: unknown };
    const kind = deviceKindOf(request.headers, body.touchPoints, body.screenShort);
    const options = await authenticationOptions(db, session.collegeId, session.uid, request, kind);
    return NextResponse.json({ options });
  } catch (err) {
    if (err instanceof PasskeyError) return NextResponse.json({ error: err.message }, { status: err.status });
    return hostelError(err, "college/student/me/hostel-attendance/passkey/options POST");
  }
}
