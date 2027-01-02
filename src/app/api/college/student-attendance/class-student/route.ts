export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadClassStudentAttendance } from "@/lib/studentAttendance/classStudent";

// One student's attendance in every subject, for a faculty member who teaches that student. Read only.
//   GET ?sectionId=S&subjectId=J&studentId=T   (the class it is opened from + the student)
// The caller's classes are resolved from session.uid; 403 unless they teach J in S and T is on that class's list.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD");
    const { searchParams } = new URL(request.url);
    const [sectionId, subjectId, studentId] = ["sectionId", "subjectId", "studentId"].map((k) => searchParams.get(k)?.trim() ?? "");
    if (![sectionId, subjectId, studentId].every((v) => v && !v.includes("/"))) {
      return NextResponse.json({ error: "Select a student of a class." }, { status: 400 });
    }
    const report = await loadClassStudentAttendance(getAdminDb(), session.collegeId, session.uid, { sectionId, subjectId, studentId });
    if (!report) return NextResponse.json({ error: "You can view this only for a student in a class you teach this semester." }, { status: 403 });
    return NextResponse.json(report);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/class-student GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
