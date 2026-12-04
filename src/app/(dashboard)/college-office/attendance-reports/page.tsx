"use client";

import { useState } from "react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { StudentAttendanceReportView } from "@/components/attendance/StudentAttendanceReportView";
import { IndividualStudentAttendance } from "@/components/attendance/IndividualStudentAttendance";

// College Office: the same student attendance report (filters, table, export) the Principal gets, across the whole
// college and view-only, plus one student's own report (Individual Student). Faculty Not Posted is deliberately not
// offered here.
export default function CollegeOfficeAttendanceReportsPage() {
  const [tab, setTab] = useState<"students" | "individual">("students");
  return (
    <div className="space-y-4">
      <SegmentedTabs value={tab} onChange={(k) => setTab(k as "students" | "individual")}
        options={[{ key: "students", label: "Students" }, { key: "individual", label: "Individual Student" }]} />
      {tab === "individual" ? <IndividualStudentAttendance /> : <StudentAttendanceReportView title="Student Attendance" />}
    </div>
  );
}
