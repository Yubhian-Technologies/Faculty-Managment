"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LabScheduleView } from "@/components/labs/LabScheduleView";

// The read-only "Lab Occupations" page every role without lab management opens: faculty, students, class leaders,
// College Office. Which lab is booked for what, and which are free.
export function LabScheduleScreen() {
  return (
    <div>
      <PageHeader title="Lab Occupations" description="View this week’s laboratory bookings by class and see which laboratories are available." />
      <LabScheduleView />
    </div>
  );
}
