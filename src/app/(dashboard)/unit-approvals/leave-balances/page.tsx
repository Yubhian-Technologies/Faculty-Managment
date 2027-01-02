"use client";

import { LeaveProfilesRoster } from "@/components/leave/LeaveProfilesRoster";

export default function UnitLeaveBalancesPage() {
  return <LeaveProfilesRoster editHrefBase="/unit-approvals/leave-balances" unitStaffOnly />;
}
