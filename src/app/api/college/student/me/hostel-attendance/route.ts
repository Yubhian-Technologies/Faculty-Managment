export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { PasskeyError } from "@/lib/attendance/passkeys";
import { findOwnStudent } from "@/lib/students/ownContext";
import { hostelError, HOSTEL_OFF_MESSAGE } from "@/lib/hostel/http";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";
import { HOSTEL_ATTENDANCE_ENABLED, HostelRefused } from "@/lib/hostel/rules";
import { getStudentHostelAttendanceView, markStudentSelfHostelAttendance } from "@/lib/hostel/attendance";

export async function GET() {
  try {
    if (!HOSTEL_ATTENDANCE_ENABLED) {
      return NextResponse.json({ allotted: false, disabled: true });
    }
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) return NextResponse.json({ allotted: false });
    const data = await getStudentHostelAttendanceView(db, session.collegeId, own.student.id, session.uid);
    return NextResponse.json(data);
  } catch (err) {
    return hostelError(err, "college/student/me/hostel-attendance GET");
  }
}

export async function POST(request: Request) {
  try {
    if (!HOSTEL_ATTENDANCE_ENABLED) {
      throw new HostelRefused("DISABLED", "Hostel attendance is currently on hold.", 403);
    }
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) throw new HostelRefused("NOT_FOUND", "Student profile not found.", 404);

    const body = ((await readJsonBody(request)) ?? {}) as {
      latitude?: unknown;
      longitude?: unknown;
      passkeyResponse?: AuthenticationResponseJSON;
      touchPoints?: unknown;
      screenShort?: unknown;
    };

    const record = await markStudentSelfHostelAttendance(
      db,
      session.collegeId,
      own.student.id,
      session.uid,
      own.student.name ?? session.email,
      body,
      request,
      Date.now(),
    );
    return NextResponse.json({ record }, { status: 201 });
  } catch (err) {
    if (err instanceof PasskeyError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return hostelError(err, "college/student/me/hostel-attendance POST");
  }
}
