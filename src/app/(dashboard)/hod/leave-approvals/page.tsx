"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveApprovalQueue } from "@/components/leave/LeaveApprovalQueue";
import { OtherLeaveGrants } from "@/components/leave/OtherLeaveGrants";
import { LongLeaveReplacements } from "@/components/leave/LongLeaveReplacements";
import { NeedsCoverCard } from "@/components/leave/NeedsCoverCard";
import { ReplacementActions } from "@/components/leave/ReplacementActions";

export default function HodLeaveApprovalsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Leave Approvals" description="Leave requests from your department." actions={<OtherLeaveGrants />} />
      <NeedsCoverCard />
      <LeaveApprovalQueue withAwaitingCover pendingExtra={<><LongLeaveReplacements /><ReplacementActions /></>} />
    </div>
  );
}
