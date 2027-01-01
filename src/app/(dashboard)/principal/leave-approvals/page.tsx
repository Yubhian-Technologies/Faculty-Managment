"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveApprovalQueue } from "@/components/leave/LeaveApprovalQueue";
import { OtherLeaveGrants } from "@/components/leave/OtherLeaveGrants";
import { LongLeaveReplacements } from "@/components/leave/LongLeaveReplacements";
import { NeedsCoverCard } from "@/components/leave/NeedsCoverCard";
import { ReplacementActions } from "@/components/leave/ReplacementActions";

export default function PrincipalLeaveApprovalsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Leave Approvals" description="Requests forwarded by HODs for your final approval." actions={<OtherLeaveGrants />} />
      <NeedsCoverCard />
      <LeaveApprovalQueue pendingExtra={<><LongLeaveReplacements /><ReplacementActions /></>} />
    </div>
  );
}
