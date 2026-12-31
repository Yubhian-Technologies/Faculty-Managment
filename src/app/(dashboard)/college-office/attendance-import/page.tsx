"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function CollegeOfficeAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/college-office/staff-attendance"
      backLabel="Back to Staff Attendance"
    />
  );
}
