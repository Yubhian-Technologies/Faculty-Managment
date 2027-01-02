"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { UnitRequests } from "@/components/officeUnits/UnitRequests";

export default function UnitLeaveApprovalsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Leave Approvals" description="Leave and permission requests from your unit." />
      <UnitRequests />
    </div>
  );
}
