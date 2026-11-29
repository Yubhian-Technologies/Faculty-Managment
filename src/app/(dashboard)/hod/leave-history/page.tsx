"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveHistoryReport } from "@/components/leave/LeaveHistoryReport";
import { ActiveLeaveNowCard } from "@/components/leave/ActiveLeaveNowCard";

export default function HodLeaveHistoryPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Register"
        description="Monthly department-wise leave records. Select a faculty member to view their complete leave history and details."
      />
      <ActiveLeaveNowCard />
      <LeaveHistoryReport
        apiUrl="/api/college/leave-history-report"
        queryKey={["hod-leave-history-report"]}
        employeeHrefBase="/hod/leave-history"
        emptyTitle="No faculty with a login in your department yet"
      />
    </div>
  );
}
