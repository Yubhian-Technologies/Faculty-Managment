"use client";

import { useState } from "react";
import { AttendanceReportView } from "@/components/attendance/AttendanceReportView";
import { ForgotCheckOutPanel } from "@/components/attendance/ForgotCheckOutPanel";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// The College Office's view of the whole college's attendance, read-only: "Faculty" = the Principal's report
// (Department -> Course, HOD + faculty, month export); "Supporting Staff" = every supporting staff member of the
// college, all units - the College Office marks and corrects supporting staff's attendance there. Faculty marking /
// permissions stay with the Principal and HOD. "Forgot Check-Out" = reasons of Office-Only Faculty and supporting staff
// for a day they didn't check out (lib/attendance/forgotCheckOut.ts), accepted or rejected here.
export default function CollegeOfficeStaffAttendancePage() {
  const [view, setView] = useState<"college" | "staff" | "forgot">("college");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Label htmlFor="staff-attendance-view">Show</Label>
        <Select value={view} onValueChange={(v) => setView(v as "college" | "staff" | "forgot")}>
          <SelectTrigger id="staff-attendance-view" className="w-64"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="college">Faculty</SelectItem>
            <SelectItem value="staff">Supporting Staff</SelectItem>
            <SelectItem value="forgot">Forgot Check-Out</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {view === "forgot" ? (
        <ForgotCheckOutPanel />
      ) : view === "college" ? (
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
