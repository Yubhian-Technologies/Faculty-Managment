"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveApprovalQueue } from "@/components/leave/LeaveApprovalQueue";
import { OtherLeaveGrants } from "@/components/leave/OtherLeaveGrants";
import { LongLeaveReplacements } from "@/components/leave/LongLeaveReplacements";
import { ReplacementActions } from "@/components/leave/ReplacementActions";

export default function PrincipalLeaveApprovalsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Leave Approvals" description="Review requests already approved by the HOD and awaiting final approval." />
      <OtherLeaveGrants />
      <LeaveApprovalQueue />
      <LongLeaveReplacements />
      <ReplacementActions />
    </div>
  );
}
