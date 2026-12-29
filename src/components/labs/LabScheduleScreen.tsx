"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LabScheduleView } from "@/components/labs/LabScheduleView";

// The read-only "Lab Occupations" page every role without lab management opens: faculty, students, class leaders,
// College Office. Which lab is booked for what, and which are free.
export function LabScheduleScreen() {
  return (
    <div>
      <PageHeader title="Lab Occupations" description="See which laboratory is booked for which class this week, and which are free." />
      <LabScheduleView />
    </div>
  );
}
