"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { ApproverInbox } from "@/components/gatePasses/ApproverInbox";

// Faculty > Gate Passes: requests from students whose class in-charge or mentor you are.
export default function PanelGatePassesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Student Gate Passes" description="Day Scholars asking to leave college" />
      <ApproverInbox showDepartment={false} />
    </div>
  );
}
