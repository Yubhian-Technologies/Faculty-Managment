"use client";

import { useState } from "react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { StudentAttendanceReportView } from "@/components/attendance/StudentAttendanceReportView";
import { IndividualStudentAttendance } from "@/components/attendance/IndividualStudentAttendance";
import { StudentAttendanceImport } from "@/components/attendance/StudentAttendanceImport";

// College Office: the same student attendance report (filters, table, export) the Principal gets, across the whole
// college and view-only, plus one student's own report (Individual Student) and the import of past attendance registers (Import Attendance). Faculty Not Posted is deliberately not
// offered here.
export default function CollegeOfficeAttendanceReportsPage() {
  const [tab, setTab] = useState<"students" | "individual" | "import">("students");
  return (
    <div className="space-y-4">
      <SegmentedTabs value={tab} onChange={(k) => setTab(k as "students" | "individual" | "import")}
        options={[{ key: "students", label: "Students" }, { key: "individual", label: "Individual Student" }, { key: "import", label: "Import Attendance" }]} />
      {tab === "import" ? <StudentAttendanceImport embedded /> : tab === "individual" ? <IndividualStudentAttendance /> : <StudentAttendanceReportView title="Student Attendance" />}
    </div>
  );
}
