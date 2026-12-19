"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/PageHeader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelIssueReport, HostelIssueStatus } from "@/types/hostel";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to update the issue.", variant: "destructive" });

function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function StudentIssuesTab({ mode }: { mode: "dcw" | "warden" }) {
  const qc = useQueryClient();
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<{ issue: HostelIssueReport; nextStatus: HostelIssueStatus } | null>(null);

  const overview = useQuery({
    queryKey: ["hostel", "overview"],
    queryFn: () => api<{ blocks: BlockSummary[] }>("/api/hostel/overview"),
  });
  const issuesQ = useQuery({
    queryKey: ["hostel", "issues"],
    refetchOnMount: "always",
    queryFn: () => api<{ issues: HostelIssueReport[] }>("/api/hostel/issues"),
  });

  const blocks = useMemo(() => overview.data?.blocks ?? [], [overview.data]);
  const issues = useMemo(() => issuesQ.data?.issues ?? [], [issuesQ.data]);

  const filtered = useMemo(() => {
    const text = q.trim().toLowerCase();
    return issues.filter((i) => {
      if (blockFilter !== "ALL" && i.blockId !== blockFilter) return false;
      if (statusFilter !== "ALL" && i.status !== statusFilter) return false;
      if (text) {
        const hay = `${i.studentName} ${i.regdNo} ${i.roomNo} ${i.blockName} ${i.category} ${i.title} ${i.description}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [issues, blockFilter, statusFilter, q]);

  const counts = useMemo(() => {
    const pending = issues.filter((i) => i.status === "PENDING").length;
    return { total: issues.length, pending, completed: issues.length - pending };
  }, [issues]);

  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "issues"] }); };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student Hostel Issues"
        description={
          mode === "dcw"
            ? "Review hostel issues reported by students across all blocks and mark them pending or completed."
            : "Review hostel issues reported by students in your assigned blocks and mark them completed."
        }
      />

      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="issue-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
          <Select value={blockFilter} onValueChange={setBlockFilter}>
            <SelectTrigger id="issue-filter-block" className="w-full sm:w-48 bg-background">
              <SelectValue placeholder="All Blocks" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Blocks</SelectItem>
              {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="issue-filter-status" className="text-xs text-muted-foreground">Status</Label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger id="issue-filter-status" className="w-full sm:w-40 bg-background">
              <SelectValue placeholder="All Statuses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="PENDING">Pending</SelectItem>
              <SelectItem value="COMPLETED">Completed</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-sm">
          <Label htmlFor="issue-filter-search" className="text-xs text-muted-foreground">Search Issues</Label>
          <Input
            id="issue-filter-search"
            placeholder="Search student, Regd. No, room, title"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <Badge variant="outline">Total: {counts.total}</Badge>
        <Badge variant="destructive">Pending: {counts.pending}</Badge>
        <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Completed: {counts.completed}</Badge>
      </div>

      {issuesQ.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{issuesQ.error instanceof Error ? issuesQ.error.message : "Unable to load issues."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((issue) => (
          <div key={issue.id} className="rounded-xl border bg-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{issue.category}</Badge>
                  {issue.issueScope === "BLOCK" && (
                    <Badge variant="secondary">
                      Block / HR Report{issue.locationDetail ? ` · ${issue.locationDetail}` : ""}
                    </Badge>
                  )}
                  <Badge variant="outline">{issue.collegeName}</Badge>
                  <Badge variant={issue.status === "COMPLETED" ? "secondary" : "destructive"} className={issue.status === "COMPLETED" ? "bg-emerald-600 text-white hover:bg-emerald-600" : undefined}>
                    {issue.status}
                  </Badge>
                </div>
                <p className="font-semibold text-base">{issue.title}</p>
                <p className="text-xs text-muted-foreground">
                  {[
                    issue.studentName,
                    issue.regdNo,
                    issue.blockName,
                    issue.roomNo ? `Room ${issue.roomNo}` : null,
                    issue.bedNo ? `Bed ${issue.bedNo}` : null,
                  ].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {issue.status === "PENDING" ? (
                  <Button size="sm" onClick={() => setTarget({ issue, nextStatus: "COMPLETED" })}>
                    Mark Completed
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setTarget({ issue, nextStatus: "PENDING" })}>
                    Mark Pending
                  </Button>
                )}
              </div>
            </div>

            <p className="text-sm whitespace-pre-wrap border-t pt-2.5">{issue.description}</p>

            {issue.resolutionNote && (
              <p className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-2.5">
                <span className="font-semibold text-foreground">Resolution Note:</span> {issue.resolutionNote}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>Reported on {fmtDateTime(issue.createdAtMs)}</span>
              {issue.status === "COMPLETED" && issue.resolvedByName && (
                <span>
                  Completed by {issue.resolvedByName}
                  {issue.resolvedAtMs ? ` · ${fmtDateTime(issue.resolvedAtMs)}` : ""}
                </span>
              )}
            </div>
          </div>
        ))}

        {!filtered.length && !issuesQ.isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {issuesQ.isLoading
              ? "Loading student issues..."
              : issues.length === 0
                ? "No student hostel issues reported yet."
                : "No issues match the current filters."}
          </div>
        )}
      </div>

      {target && (
        <IssueStatusDialog
          issue={target.issue}
          nextStatus={target.nextStatus}
          onClose={() => setTarget(null)}
          onSaved={() => { setTarget(null); reload(); }}
        />
      )}
    </div>
  );
}

function IssueStatusDialog({
  issue, nextStatus, onClose, onSaved,
}: {
  issue: HostelIssueReport;
  nextStatus: HostelIssueStatus;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [resolutionNote, setResolutionNote] = useState(issue.resolutionNote ?? "");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api(`/api/hostel/issues/${issue.id}`, "PATCH", {
        status: nextStatus,
        resolutionNote,
      });
      toast({
        title: nextStatus === "COMPLETED"
          ? "Issue marked as completed and student notified."
          : "Issue marked as pending.",
      });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{nextStatus === "COMPLETED" ? "Mark Issue Completed" : "Reopen Issue as Pending"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm font-medium">{issue.title}</p>
          <div className="space-y-1.5">
            <Label className="text-xs">Action / Resolution Note (optional)</Label>
            <Textarea
              rows={3}
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder={nextStatus === "COMPLETED" ? "e.g. Fan capacitor replaced by electrician." : "Reason for marking pending again."}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? "Saving..." : nextStatus === "COMPLETED" ? "Confirm Completed" : "Confirm Pending"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
