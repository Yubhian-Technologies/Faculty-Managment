"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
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
import type { HostelIssueReport } from "@/types/hostel";

const CATEGORIES = ["Electrical", "Plumbing", "Cleaning", "Wi-Fi / Internet", "Furniture", "Water / Mess", "Safety", "Other"];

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

export default function StudentHostelIssuesPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const portal = useQuery({
    queryKey: ["student", "hostel-portal"],
    queryFn: () => api<{ hosteller: boolean; allotment?: { blockName: string; roomNo: string; bedNo: number } | null }>("/api/college/student/me/hostel-portal"),
  });
  const q = useQuery({
    queryKey: ["student", "hostel-issues"],
    refetchOnMount: "always",
    queryFn: () => api<{ issues: HostelIssueReport[] }>("/api/college/student/me/hostel-issues"),
  });

  if (portal.data && !portal.data.hosteller) {
    return (
      <div className="space-y-4">
        <PageHeader title="Report Issues" description="Report hostel issues to your Warden and Deputy Chief Warden." />
        <p className="text-sm text-muted-foreground">Hostel issue reporting is available for hostel students only.</p>
      </div>
    );
  }

  const issues = q.data?.issues ?? [];
  const allot = portal.data?.allotment;
  const reload = () => { void qc.invalidateQueries({ queryKey: ["student", "hostel-issues"] }); };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Report Issues"
        description={
          allot
            ? `${allot.blockName}${allot.roomNo ? ` · Room ${allot.roomNo}` : ""} · Report maintenance or hostel issues to Wardens & Deputy Chief Warden.`
            : "Report hostel issues to your Warden and Deputy Chief Warden."
        }
        actions={
          <Button size="sm" onClick={() => setOpen(true)} disabled={portal.data ? !allot : false}>
            <Plus className="h-4 w-4 mr-1.5" />
            Report Issue
          </Button>
        }
      />

      {portal.data && !allot && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
          You need an active hostel room allotment before you can submit a hostel issue report.
        </div>
      )}

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load your hostel issues."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="space-y-3">
        {issues.map((issue) => (
          <div key={issue.id} className="rounded-xl border bg-card p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{issue.category}</Badge>
                <Badge
                  variant={issue.status === "COMPLETED" ? "secondary" : "destructive"}
                  className={issue.status === "COMPLETED" ? "bg-emerald-600 text-white hover:bg-emerald-600" : undefined}
                >
                  {issue.status}
                </Badge>
              </div>
              <span className="text-[11px] text-muted-foreground">{fmtDateTime(issue.createdAtMs)}</span>
            </div>

            <p className="font-semibold text-base">{issue.title}</p>
            <p className="text-sm whitespace-pre-wrap">{issue.description}</p>

            {issue.resolutionNote && (
              <p className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-2.5">
                <span className="font-semibold text-foreground">Resolution Note:</span> {issue.resolutionNote}
              </p>
            )}

            {issue.status === "COMPLETED" && issue.resolvedByName && (
              <p className="text-[11px] text-muted-foreground">
                Completed by {issue.resolvedByName}
                {issue.resolvedAtMs ? ` · ${fmtDateTime(issue.resolvedAtMs)}` : ""}
              </p>
            )}
          </div>
        ))}

        {!issues.length && !q.isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {q.isLoading ? "Loading your reported issues..." : "You have not reported any hostel issues yet."}
          </div>
        )}
      </div>

      {open && (
        <ReportIssueDialog
          onClose={() => setOpen(false)}
          onSubmitted={() => { setOpen(false); reload(); }}
        />
      )}
    </div>
  );
}

function ReportIssueDialog({
  onClose, onSubmitted,
}: {
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api("/api/college/student/me/hostel-issues", "POST", { category, title, description });
      toast({ title: "Issue reported to your Warden and Deputy Chief Warden." });
      onSubmitted();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Unable to submit issue.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>Report Hostel Issue</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Label className="text-xs">Category *</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Issue Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ceiling fan not working" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Description *</Label>
            <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the issue in detail." />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Submitting..." : "Submit Issue"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
