"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function LibraryAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/library/staff-attendance"
      backLabel="Back to Staff Attendance"
    />
  );
}
