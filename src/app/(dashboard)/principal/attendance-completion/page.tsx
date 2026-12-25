"use client";

import { FacultyAttendanceCompletionView } from "@/components/attendance/FacultyAttendanceCompletionView";
import { ProgrammeCorrection } from "@/components/programmes/ProgrammeCorrection";

export default function PrincipalAttendanceCompletionPage() {
  return (
    <div className="space-y-6">
      <FacultyAttendanceCompletionView
        title="Attendance Completion"
        description="Check whether faculty submitted student attendance for their scheduled periods, and whether it was on time."
      />
      <ProgrammeCorrection />
    </div>
  );
}
