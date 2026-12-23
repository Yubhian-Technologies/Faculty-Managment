"use client";

import { useState } from "react";
import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// The College Office's view of the whole college's attendance, read-only: "Faculty" = the Principal's report
// (Department -> Course, HOD + faculty, month export); "Supporting Staff" = every supporting staff member of the
// college, all units - the College Office marks and corrects supporting staff's attendance there. Faculty marking /
// permissions stay with the Principal and HOD.
export default function CollegeOfficeStaffAttendancePage() {
  const [view, setView] = useState<"college" | "staff">("college");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Label htmlFor="staff-attendance-view">Show</Label>
        <Select value={view} onValueChange={(v) => setView(v as "college" | "staff")}>
          <SelectTrigger id="staff-attendance-view" className="w-64"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="college">Faculty</SelectItem>
            <SelectItem value="staff">Supporting Staff</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {view === "college" ? (
        <AttendanceReportView
          key="college"
          title="Staff Attendance"
          description="Daily attendance of the college's faculty, verified by face and location."
          groupByDepartmentAndCourse
          reportScope="college"
        />
      ) : (
        <AttendanceReportView
          key="staff"
          title="Staff Attendance"
          description="Daily attendance of every supporting staff member of the college, verified by face and location. Use Mark to enter or correct a day for someone."
          reportScope="staff"
          allowManualMark
          monthlyViewBasePath="/college-office/staff-attendance"
        />
      )}
    </div>
  );
}
