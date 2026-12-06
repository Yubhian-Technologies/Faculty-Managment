"use client";

import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useDayScholar } from "@/hooks/useDayScholar";
import { PageHeader } from "@/components/shared/PageHeader";
import { MyPasses } from "@/components/gatePasses/MyPasses";
import { BlockedNotice } from "@/components/gatePasses/BlockedNotice";
import { fetchBlocker } from "@/components/gatePasses/api";
import { RequestForm } from "@/components/gatePasses/RequestForm";

// Student > Gate Pass: raise an out-permission request (Day Scholars) and see earlier ones.
export default function StudentGatePassPage() {
  const router = useRouter();
  const { eligible, loading } = useDayScholar();
  // Re-checked every minute: the day can end (or a pass be cancelled) while the page is open.
  const { data: blocker, isLoading: checking } = useQuery({
    queryKey: ["gate-passes", "status"], queryFn: fetchBlocker, enabled: eligible, refetchInterval: 60_000, staleTime: 0,
  });
  if (loading || (eligible && checking)) return null;
  if (!eligible) {
    return (
      <div className="space-y-6">
        <PageHeader title="Gate Pass" description="Permission to leave college during working hours" />
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Gate Pass is for Day Scholars.</p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Gate Pass" description="Permission to leave college during working hours" />
      {blocker ? <BlockedNotice blocker={blocker} /> : <RequestForm onRaised={(id) => router.push(`/student/gate-pass/${id}`)} />}
      <MyPasses />
    </div>
  );
}
