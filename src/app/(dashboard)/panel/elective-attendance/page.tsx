"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { ElectiveAttendanceMarker } from "@/components/openElectives/ElectiveAttendanceMarker";

// Faculty > Elective Attendance: mark an elective batch (students of several sections) once. Reached by URL until a menu
// entry is added to navConfig.ts (protected file).
export default function ElectiveAttendancePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Elective Attendance" description="Mark your elective batch once; every student gets the period in their own attendance" />
      <ElectiveAttendanceMarker />
    </div>
  );
}
