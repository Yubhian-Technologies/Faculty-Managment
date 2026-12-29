"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { AcademicCalendarView } from "@/components/semester/AcademicCalendarView";

// The published Academic Calendar for your class, read-only (api/college/academic-calendar decides what is shown).
export default function StudentAcademicCalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Academic Calendar" description="The annual academic calendar for your class, covering commencement, instruction, mid-semester examinations, vacations and end-semester examinations." />
      <AcademicCalendarView />
    </div>
  );
}
