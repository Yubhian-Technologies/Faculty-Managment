"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { ApproverInbox } from "@/components/gatePasses/ApproverInbox";

// HOD > Gate Passes: Day Scholar out-permission requests, plus the department's recent passes.
export default function HodGatePassesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Student Gate Passes" description="Day Scholars asking to leave college" />
      <ApproverInbox showDepartment />
    </div>
  );
}
