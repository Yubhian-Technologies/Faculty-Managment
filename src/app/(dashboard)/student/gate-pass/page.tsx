"use client";

import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useDayScholar } from "@/hooks/useDayScholar";
import { PageHeader } from "@/components/shared/PageHeader";
import { MyPasses } from "@/components/gatePasses/MyPasses";
import { BlockedNotice } from "@/components/gatePasses/BlockedNotice";
import { fetchRequestState } from "@/components/gatePasses/api";
import { RequestForm } from "@/components/gatePasses/RequestForm";

// Student > Gate Pass: raise an out-permission request for some of today's periods (Day Scholars) and see earlier ones.
export default function StudentGatePassPage() {
  const router = useRouter();
  const { eligible, loading } = useDayScholar();
  // Re-checked every minute: a period can start (or a pass be cancelled) while the page is open.
  const { data: state, isLoading: checking } = useQuery({
    queryKey: ["gate-passes", "status"], queryFn: fetchRequestState, enabled: eligible, refetchInterval: 60_000, staleTime: 0,
  });
  const blocker = state?.blocker ?? null;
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
      {blocker ? <BlockedNotice blocker={blocker} /> : <RequestForm periods={state?.periods ?? []} onRaised={(id) => router.push(`/student/gate-pass/${id}`)} />}
      <MyPasses />
    </div>
  );
}
