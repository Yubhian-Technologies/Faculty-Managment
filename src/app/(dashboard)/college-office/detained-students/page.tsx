"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { DetainedRegister } from "@/components/students/lifecycle/DetainedRegister";

export default function DetainedStudentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader backHref="/college-office/students" title="Detained & Discontinued" description="Manage students who are detained, discontinued or reinstated." />
      <DetainedRegister />
    </div>
  );
}
