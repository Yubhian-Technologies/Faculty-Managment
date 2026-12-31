"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LabScheduleView } from "@/components/labs/LabScheduleView";

// Supporting Staff: only the laboratories that name them in a lab role, with each one's week.
export default function MyLabsPage() {
  return (
    <div>
      <PageHeader title="My Labs" description="This week's classes in the laboratories assigned to you." />
      <LabScheduleView mine emptyHint="Your HOD adds you to a lab under Lab Schedule." />
    </div>
  );
}
