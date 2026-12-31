"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function TAndPAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/t-and-p/staff-attendance"
      backLabel="Back to Staff Attendance"
    />
  );
}
