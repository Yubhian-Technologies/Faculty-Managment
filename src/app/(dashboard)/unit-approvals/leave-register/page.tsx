"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveHistoryReport } from "@/components/leave/LeaveHistoryReport";

export default function UnitLeaveRegisterPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Leave Register" description="Monthly leave records of your unit. Select a name to see the complete leave history." />
      <LeaveHistoryReport
        apiUrl="/api/college/leave-history-report"
        queryKey={["unit-leave-history-report"]}
        employeeHrefBase="/unit-approvals/leave-register"
        emptyTitle="No staff with a login in your unit yet"
        showCategoryFilter={false}
      />
    </div>
  );
}
