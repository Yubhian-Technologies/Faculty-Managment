"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { LeaveProfileView } from "@/components/leave/LeaveProfileView";

export default function TheatreAdminLeavePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="My Leave" description="Leave balance and leave request history." />
      <LeaveProfileView applyHref="/theatre-admin/leave/apply" historyBaseHref="/theatre-admin/leave/history" />
    </div>
  );
}
