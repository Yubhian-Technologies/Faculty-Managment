"use client";

import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";

// Read-only view of the supporting staff's daily attendance (every unit of the college).
// Check-in / check-out and corrections stay with each staff member and their unit head.
export default function PrincipalStaffAttendancePage() {
  return (
    <AttendanceReportView
      title="Staff Attendance"
      description="Daily attendance of every supporting staff member of the college, verified by face and location."
      reportScope="staff"
    />
  );
}
