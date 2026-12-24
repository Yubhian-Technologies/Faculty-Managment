"use client";

import { FacultyAttendanceCompletionView } from "@/components/attendance/FacultyAttendanceCompletionView";
import { ProgrammeCorrection } from "@/components/programmes/ProgrammeCorrection";

export default function HodAttendanceCompletionPage() {
  return (
    <div className="space-y-6">
      <FacultyAttendanceCompletionView
        title="Attendance Completion"
        description="Check whether your department's faculty submitted student attendance for their scheduled periods, and whether it was on time."
        hodScoped
      />
      <ProgrammeCorrection />
    </div>
  );
}
