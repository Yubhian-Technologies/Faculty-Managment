"use client";

import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";

// Read-only view of the supporting staff's daily attendance (this department's staff).
// Check-in / check-out and corrections stay with each staff member and their unit head.
export default function HodStaffAttendancePage() {
  return (
    <AttendanceReportView
      title="Staff Attendance"
      description="Daily attendance of your department's supporting staff, verified by face and location."
      reportScope="staff"
    />
  );
}
