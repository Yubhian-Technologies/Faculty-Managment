export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { getHostelStudentDetail } from "@/lib/hostel/server";
import { visibleRecord } from "@/lib/students/visibilityServer";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ collegeId: string; studentId: string }> },
) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const { collegeId, studentId } = await params;
    const detail = await getHostelStudentDetail(db, locationId, actor, collegeId, studentId);
    return NextResponse.json({ ...detail, student: await visibleRecord(db, collegeId, actor.role, detail.student) });
  } catch (err) {
    return hostelError(err, "hostel/students/[collegeId]/[studentId] GET");
  }
}
