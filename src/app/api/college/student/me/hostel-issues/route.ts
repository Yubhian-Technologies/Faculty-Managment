export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { findOwnStudent } from "@/lib/students/ownContext";
import { hostelEnabledForCollege } from "@/lib/hostel/enabled";
import { HOSTEL_OFF_MESSAGE, hostelError, SERVER_ERROR_MESSAGE, UNAUTHORIZED_MESSAGE } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { createStudentHostelIssue, listStudentOwnIssues } from "@/lib/hostel/issues";

export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) {
      return NextResponse.json({ issues: [] });
    }
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok || own.student.hosteller !== true) {
      return NextResponse.json({ issues: [] });
    }
    const college = await db.collection("colleges").doc(session.collegeId).get();
    const locationId = (college.data() as { locationId?: string } | undefined)?.locationId;
    if (!locationId) return NextResponse.json({ issues: [] });

    const issues = await listStudentOwnIssues(db, locationId, session.collegeId, own.student.id);
    return NextResponse.json({ issues });
  } catch (err) {
    if (err instanceof Error && ["UNAUTHORIZED", "NO_COLLEGE_CONTEXT"].includes(err.message)) {
      return NextResponse.json({ error: UNAUTHORIZED_MESSAGE }, { status: 401 });
    }
    console.error("[college/student/me/hostel-issues GET]", err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    if (!(await hostelEnabledForCollege(db, session.collegeId))) {
      throw new HostelRefused("HOSTEL_OFF", HOSTEL_OFF_MESSAGE, 403);
    }
    const own = await findOwnStudent(db, session.collegeId, session.uid);
    if (!own.ok) throw new HostelRefused("UNLINKED", "Your student profile is not linked yet.", 403);

    const college = await db.collection("colleges").doc(session.collegeId).get();
    const locationId = (college.data() as { locationId?: string } | undefined)?.locationId;
    if (!locationId) throw new Error("NO_LOCATION_CONTEXT");

    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;
    const issue = await createStudentHostelIssue(
      db,
      locationId,
      session.collegeId,
      {
        id: own.student.id,
        uid: session.uid,
        name: own.student.name,
        rollNumber: own.student.rollNumber,
        hosteller: own.student.hosteller,
      },
      body,
      Date.now(),
    );
    return NextResponse.json({ issue }, { status: 201 });
  } catch (err) {
    return hostelError(err, "college/student/me/hostel-issues POST");
  }
}
