"use client";

import { use } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { LeaveProfileView } from "@/components/leave/LeaveProfileView";

export default function UnitEmployeeLeaveHistoryPage({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = use(params);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave History"
        description="Complete leave record of this staff member."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/unit-approvals/leave-register">
              <ArrowLeft className="h-4 w-4 mr-1" />
              Back to Register
            </Link>
          </Button>
        }
      />
      <LeaveProfileView uid={uid} historyBaseHref={`/unit-approvals/leave-register/${uid}/history`} />
    </div>
  );
}
