"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { AcademicCalendarView } from "@/components/semester/AcademicCalendarView";

// The published Academic Calendar for the departments you head, read-only (api/college/academic-calendar decides what is shown).
export default function HodAcademicCalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Academic Calendar" description="The academic calendar of the year for the departments you head: commencement, instruction, Mid exams, vacations and end exams." />
      <AcademicCalendarView />
    </div>
  );
}
