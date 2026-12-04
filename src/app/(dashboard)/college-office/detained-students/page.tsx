"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";

export default function DetainedStudentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Detained & Discontinued" description="Students detained to repeat a semester, placed in a junior batch, discontinued or reinstated." />
      <DetainedRegister />
    </div>
  );
}
