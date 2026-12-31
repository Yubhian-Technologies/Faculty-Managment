"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function HodAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/hod/faculty-attendance"
      backLabel="Back to Faculty Attendance"
    />
  );
}
