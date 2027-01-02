"use client";

import { AttendanceImportPage } from "@/components/attendance/AttendanceImportPage";

export default function CollegeOfficeAttendanceImportPage() {
  return (
    <AttendanceImportPage
      title="Import Attendance History"
      backHref="/college-office/staff-attendance?tab=staff"
      backLabel="Back to Staff Attendance"
    />
  );
}
