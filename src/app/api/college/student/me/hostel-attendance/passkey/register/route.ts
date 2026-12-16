export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { PasskeyError, registrationOptions, verifyRegistration } from "@/lib/attendance/passkeys";
import { deviceKindOf } from "@/lib/attendance/passkeyDevice";
import { findOwnStudent } from "@/lib/students/ownContext";
import { hostelError, HOSTEL_OFF_MESSAGE } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    const labelName = own.ok ? (own.student.rollNumber || own.student.name || session.email) : session.email;

    const body = ((await readJsonBody(request)) ?? {}) as {
      action?: "options" | "verify";
      response?: RegistrationResponseJSON;
      label?: string;
      touchPoints?: unknown;
      screenShort?: unknown;
    };

    if (body.action === "options") {
      const kind = deviceKindOf(request.headers, body.touchPoints, body.screenShort);
      const options = await registrationOptions(db, session.collegeId, session.uid, labelName, request, kind);
      return NextResponse.json({ options });
    }
    if (body.action === "verify" && body.response) {
      const saved = await verifyRegistration(db, session.collegeId, session.uid, body.response, body.label ?? "My phone", request);
      return NextResponse.json({ passkey: saved }, { status: 201 });
    }
    return NextResponse.json({ error: "Invalid passkey registration request." }, { status: 400 });
  } catch (err) {
    if (err instanceof PasskeyError) return NextResponse.json({ error: err.message }, { status: err.status });
    return hostelError(err, "college/student/me/hostel-attendance/passkey/register POST");
  }
}
