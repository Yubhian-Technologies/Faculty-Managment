"use client";

import { useState } from "react";
import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";
import { AttendanceWithPermissionsTabs } from "@/components/attendance/permissions/AttendanceWithPermissionsTabs";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// "Attendance" = daily self check-in/out marking only, college-wide.
// Reports/history/completion views live under the separate "Attendance
// Reports" tab (/principal/attendance-reports) - see that page for why
// they're split out. Import is reached via the "Import" link
// AttendanceReportView already renders internally (importHref), not a
// separate tab.
// "Supporting Staff" = every supporting staff member (office units such as Exam Cell / IQAC, and department staff):
// the Principal and Vice Principal can mark or correct their attendance there.
export default function PrincipalAttendanceReportPage() {
  const [view, setView] = useState<"faculty" | "staff">("faculty");
  return (
    <AttendanceWithPermissionsTabs>
    <div className="mb-4 flex items-center gap-3">
      <Label htmlFor="principal-attendance-view">Show</Label>
      <Select value={view} onValueChange={(v) => setView(v as "faculty" | "staff")}>
        <SelectTrigger id="principal-attendance-view" className="w-64"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="faculty">Faculty</SelectItem>
          <SelectItem value="staff">Supporting Staff</SelectItem>
        </SelectContent>
      </Select>
    </div>
    {view === "faculty" ? (
      <AttendanceReportView
        key="faculty"
        title="Attendance Report"
        description="Daily attendance of the faculty, verified by face and location."
        groupByDepartmentAndCourse
        collegeWide
        allowManualMark
        monthlyViewBasePath="/principal/attendance-report"
        importHref="/principal/attendance-import"
      />
    ) : (
      <AttendanceReportView
        key="staff"
        title="Supporting Staff Attendance"
        description="Daily attendance of every supporting staff member of the college (office units and departments), verified by face and location. Use Mark to enter or correct a day."
        reportScope="staff"
        allowManualMark
      />
    )}
    </AttendanceWithPermissionsTabs>
  );
}
