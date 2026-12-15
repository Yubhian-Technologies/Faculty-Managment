"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bug, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { useAuthStore } from "@/store/authStore";
import { ROLE_LABELS, type UserRole } from "@/types";
import { formatDateTime } from "@/lib/utils";
import { BUG_REPORT_STATUS_LABELS, BUG_REPORT_STATUSES, type BugReport, type BugReportStatus } from "@/lib/bugReports/types";
import { listReports, type ReportView } from "./api";
import { ReportDetailDialog } from "./ReportDetailDialog";
import { ReportForm } from "./ReportForm";
import { ReportStatusBadge } from "./ReportStatusBadge";

// Reports: everyone raises and follows their own; the Super Admin also sees every report and moves each along.
export function ReportsWorkspace({ initialUrl, openForm }: { initialUrl: string; openForm: boolean }) {
  const qc = useQueryClient();
  const isSuperAdmin = useAuthStore((s) => s.user?.role === "SUPER_ADMIN");
  // The Super Admin lands on every report; the tab they pick afterwards wins.
  const [picked, setPicked] = useState<ReportView | null>(null);
  const view: ReportView = picked ?? (isSuperAdmin ? "all" : "mine");
  const [filter, setFilter] = useState<BugReportStatus | "ALL">("ALL");
  const [formOpen, setFormOpen] = useState(openForm);
  const [selected, setSelected] = useState<BugReport | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["bug-reports", view], queryFn: () => listReports(view), staleTime: 15_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["bug-reports"] });
  const rows = (data ?? []).filter((r) => filter === "ALL" || r.status === filter);
  const count = (s: BugReportStatus) => (data ?? []).filter((r) => r.status === s).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" description={view === "all" ? "Bugs reported by every login. Open one to update its status." : "Problems you have reported, and where each one stands."}
        actions={<Button onClick={() => setFormOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Raise a Report</Button>} />

      {isSuperAdmin && (
        <SegmentedTabs value={view} onChange={(k) => { setPicked(k as ReportView); setFilter("ALL"); }} options={[{ key: "all", label: "All Reports" }, { key: "mine", label: "My Reports" }]} />
      )}

      {view === "all" && (
        <div className="flex flex-wrap gap-2">
          {(["ALL", ...BUG_REPORT_STATUSES] as const).map((s) => (
            <Button key={s} size="sm" variant={filter === s ? "default" : "outline"} onClick={() => setFilter(s)}>
              {s === "ALL" ? `All (${data?.length ?? 0})` : `${BUG_REPORT_STATUS_LABELS[s]} (${count(s)})`}
            </Button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">{[1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl border bg-muted/40" />)}</div>
      ) : isError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center" role="alert">
          <p className="text-sm font-medium text-red-800">Unable to load reports.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Try again</Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-4 py-10 text-center" role="status">
          <Bug className="mx-auto mb-2 h-10 w-10 text-muted-foreground/60" aria-hidden />
          <p className="text-sm font-medium">{filter === "ALL" ? "No reports yet." : "No reports with this status."}</p>
          {view === "mine" && <p className="mt-1 text-xs text-muted-foreground">Use Raise a Report to tell us about a problem.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <button key={r.id} type="button" onClick={() => setSelected(r)} className="flex w-full items-start gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-muted/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.screenshotUrl} alt="" className="h-16 w-24 shrink-0 rounded-md border object-cover" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-semibold">{r.title}</p><ReportStatusBadge status={r.status} /></div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{r.url}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {view === "all" && <>{r.reporterName}{r.reporterIdNumber ? ` (${r.reporterIdNumber})` : ""} · {ROLE_LABELS[r.reporterRole as UserRole] ?? r.reporterRole} · </>}
                  {formatDateTime(new Date(r.createdAt))}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {formOpen && <ReportForm open onOpenChange={setFormOpen} initialUrl={initialUrl} onCreated={refresh} />}
      <ReportDetailDialog key={selected?.id ?? "none"} report={selected} canManage={isSuperAdmin && view === "all"} onClose={() => setSelected(null)}
        onChanged={(updated) => { setSelected(updated); refresh(); }} />
    </div>
  );
}
