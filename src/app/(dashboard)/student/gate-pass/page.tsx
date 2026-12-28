"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { BlockedNotice } from "@/components/gatePasses/BlockedNotice";
import { fetchPasses, fetchRequestState } from "@/components/gatePasses/api";
import { MyPasses } from "@/components/gatePasses/MyPasses";
import { RequestForm } from "@/components/gatePasses/RequestForm";
import { LastOutcome, TodayPass } from "@/components/gatePasses/TodayPass";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useDayScholar } from "@/hooks/useDayScholar";

const message = (err: unknown, fallback: string) => (err ? (err instanceof Error ? err.message : fallback) : null);

// Student > Gate Pass: today's pass (or the form to ask for one) first, earlier passes below (Day Scholars).
export default function StudentGatePassPage() {
  const router = useRouter();
  const { eligible, reason, loading } = useDayScholar();
  // Re-checked every minute: a period can start, or an approver decide, while the page is open.
  const status = useQuery({ queryKey: ["gate-passes", "status"], queryFn: fetchRequestState, enabled: eligible, refetchInterval: 60_000, staleTime: 0 });
  const blocker = status.data?.blocker ?? null;
  // The list is re-read each minute only while a pass of today is open: that is when its status can change.
  const mine = useQuery({ queryKey: ["gate-passes", "mine"], queryFn: () => fetchPasses("mine"), enabled: !loading, refetchInterval: blocker?.passId ? 60_000 : false });

  const passes = mine.data ?? [];
  const held = blocker?.passId ? passes.find((p) => p.id === blocker.passId) : undefined;
  const open = held && (held.status === "PENDING" || held.status === "APPROVED") && !held.isExpired ? held : undefined;
  // The list already says the pass is over but the page's state is from before that: ask again, so the form comes back.
  const outdated = !!held && !open;
  const { refetch } = status;
  useEffect(() => { if (outdated) void refetch(); }, [outdated, refetch]);
  const today = passes[0]?.serverTime && new Date(passes[0].serverTime).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const latest = passes[0]?.passDate === today ? passes[0] : undefined;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <PageHeader title="Gate Pass" description="Ask to leave college during today's class hours. Leave only after it is approved." />

      {loading || (eligible && status.isLoading) ? (
        <div className="h-96 animate-shimmer rounded-xl border bg-muted" aria-busy="true" aria-label="Loading gate pass" />
      ) : !eligible ? (
        <Card role="status"><EmptyState className="py-12 [&_p]:max-w-md" icon={<CircleAlert className="size-5" />} title="Gate Pass Not Available" description={reason ?? "Gate Pass is for Day Scholars."} /></Card>
      ) : status.error && !status.data ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4" role="alert">
          <p className="text-sm text-destructive">{message(status.error, "Unable to load today's periods.")}</p>
          <Button variant="outline" size="sm" onClick={() => status.refetch()}>Try Again</Button>
        </Card>
      ) : open ? (
        <TodayPass pass={open} />
      ) : (blocker?.passId && mine.isFetching) || (outdated && status.isFetching) ? (
        <div className="h-48 animate-shimmer rounded-xl border bg-muted" aria-busy="true" aria-label="Loading gate pass" />
      ) : blocker ? (
        <BlockedNotice blocker={blocker} />
      ) : (
        <div className="space-y-4">
          {latest && <LastOutcome pass={latest} />}
          <RequestForm periods={status.data?.periods ?? []} onRaised={(id) => router.push(`/student/gate-pass/${id}`)} />
        </div>
      )}

      <MyPasses passes={passes.filter((p) => p.id !== open?.id)} loading={loading || mine.isLoading} error={mine.data ? null : message(mine.error, "Unable to load gate passes.")} onRetry={() => mine.refetch()} />
    </div>
  );
}
