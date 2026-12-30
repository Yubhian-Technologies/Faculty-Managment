"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { AcademicCalendarView } from "@/components/semester/AcademicCalendarView";

// The published Academic Calendar for your department, read-only (api/college/academic-calendar decides what is shown).
export default function FacultyAcademicCalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Academic Calendar" description="The academic calendar of the year for your department: commencement, instruction, mid-semester examinations, vacations and end-semester examinations." />
      <AcademicCalendarView />
    </div>
  );
}
