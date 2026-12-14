export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { resetHostelStudentPasskey } from "@/lib/hostel/attendance";

export async function POST(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const body = ((await readJsonBody(request)) ?? {}) as { collegeId?: string; studentId?: string };
    if (!body.collegeId || !body.studentId) {
      throw new HostelRefused("BAD_INPUT", "Select a student.", 400);
    }
    const out = await resetHostelStudentPasskey(db, locationId, actor, body.collegeId, body.studentId);
    return NextResponse.json(out);
  } catch (err) {
    return hostelError(err, "hostel/attendance/reset-passkey POST");
  }
}
