"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function PrincipalAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/principal/attendance-report"
      backLabel="Back to Attendance Report"
    />
  );
}
