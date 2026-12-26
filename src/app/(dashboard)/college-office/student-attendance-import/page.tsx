"use client";

import { StudentAttendanceImport } from "@/components/attendance/StudentAttendanceImport";

// Also opened directly (and by the HOD at /hod/student-attendance-import); the College Office reaches it as the
// "Import" tab of Student Attendance.
export default function StudentAttendanceImportPage() {
  return <StudentAttendanceImport />;
}
