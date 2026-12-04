"use client";

import { useParams, useSearchParams } from "next/navigation";
import { StudentAttendanceHistoryReport } from "@/components/attendance/StudentAttendanceHistoryReport";
import { resolveListBack } from "@/lib/listReturn";

// A student's attendance history, opened from the Principal / VP Students overview (the student's quick panel).
export default function PrincipalStudentAttendanceHistoryPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const searchParams = useSearchParams();
  const name = searchParams.get("name") || "Student";
  const backHref = resolveListBack(searchParams, "/principal/students");
  return <StudentAttendanceHistoryReport studentId={studentId} studentName={name} backHref={backHref} />;
}
