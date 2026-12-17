"use client";

import { IndividualStudentAttendance } from "@/components/attendance/IndividualStudentAttendance";
import { useState } from "react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { StudentAttendanceReportView } from "@/components/attendance/StudentAttendanceReportView";
import { FacultyNotPostedView } from "@/components/attendance/FacultyNotPostedView";
import { StudentAttendanceDashboard } from "@/components/attendance/StudentAttendanceDashboard";

type Person = "dashboard" | "faculty" | "students" | "individual";

// Student and faculty attendance reports. Every student view is one page: filters (Department -> Course -> Year -> Section)
// plus a Load button - no multi-page drill-downs. The old nested /attendance-reports/... and /attendance-history/... routes redirect here.
export default function PrincipalAttendanceReportsPage() {
  const [person, setPerson] = useState<Person>("dashboard");

  return (
    <div className="space-y-4">
      <SegmentedTabs
        value={person}
        onChange={(k) => setPerson(k as Person)}
        options={[
          { key: "dashboard", label: "Dashboard" },
          { key: "students", label: "Students" },
          { key: "individual", label: "Individual Student" },
          { key: "faculty", label: "Pending Attendance" },
        ]}
      />

      {person === "dashboard" ? (
        <StudentAttendanceDashboard scope="college" />
      ) : person === "individual" ? (
        <IndividualStudentAttendance />
      ) : person === "faculty" ? (
        <FacultyNotPostedView />
      ) : (
        <StudentAttendanceReportView title="Student Attendance" />
      )}
    </div>
  );
}
