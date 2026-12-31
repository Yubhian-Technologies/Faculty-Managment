"use client";

import { useState } from "react";
import { Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { toast } from "@/hooks/useToast";
import { SECTION_LABELS, SECTION_ORDER, downloadEventReportPdf, downloadEventReportXlsx, type ReportMeta, type ReportSection } from "@/lib/eventRequests/downloadReport";
import { monthRange, selectForReport, type StatusFilter } from "@/lib/eventRequests/report";
import { fetchReportRequests } from "./api";

// Event Requests report for the HOD (own departments), Principal, Vice Principal and College Admin (whole college):
// by month or by date range, Excel (register + faculty and department summaries) or PDF.

const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);

export function ExportReportDialog({ open, onOpenChange, scopeLabel }: { open: boolean; onOpenChange: (open: boolean) => void; scopeLabel: string }) {
  const { collegeInfo } = useCollegeInfo();
  const [mode, setMode] = useState<"month" | "range">("month");
  const [month, setMonth] = useState(thisMonth());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<StatusFilter>("APPROVED");
  const [sections, setSections] = useState<ReportSection[]>(["REGISTER"]);
  const toggle = (s: ReportSection) => setSections((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);

  async function run(kind: "xlsx" | "pdf") {
    const range = mode === "month" ? monthRange(month) : from && to ? { from, to } : null;
    if (!range) { toast({ variant: "destructive", title: mode === "month" ? "Choose a month." : "Choose a start and end date." }); return; }
    if (range.to < range.from) { toast({ variant: "destructive", title: "The end date can't be before the start date." }); return; }
    if (sections.length === 0) { toast({ variant: "destructive", title: "Choose at least one part of the report." }); return; }
    setBusy(kind);
    try {
      const rows = selectForReport(await fetchReportRequests(range.from, range.to), { ...range, status });
      if (rows.length === 0) { toast({ variant: "destructive", title: "No events found in this period." }); return; }
      const meta: ReportMeta = {
        ...(collegeInfo?.name ? { college: { name: collegeInfo.name, logoUrl: collegeInfo.logoUrl } } : {}),
        scope: scopeLabel, ...range, sections: SECTION_ORDER.filter((x) => sections.includes(x)), statusLabel: status === "APPROVED" ? "Approved events" : "All requests",
      };
      await (kind === "xlsx" ? downloadEventReportXlsx(rows, meta) : downloadEventReportPdf(rows, meta));
      onOpenChange(false);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to download the report." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Download Event Report</DialogTitle>
          <DialogDescription>Events that fall in the period: type, name, dates, faculty, industry experts invited, and faculty-wise and department-wise counts.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <SegmentedTabs value={mode} onChange={(k) => setMode(k as "month" | "range")} options={[{ key: "month", label: "Month" }, { key: "range", label: "Date Range" }]} />
          {mode === "month" ? (
            <div className="space-y-2">
              <Label>Month</Label>
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2"><Label>From</Label><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
              <div className="space-y-2"><Label>To</Label><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
            </div>
          )}
          <div className="space-y-2">
            <Label>Include</Label>
            <SegmentedTabs value={status} onChange={(k) => setStatus(k as StatusFilter)} options={[{ key: "APPROVED", label: "Approved Events" }, { key: "ALL", label: "All Requests" }]} />
          </div>
          <div className="space-y-2">
            <Label>Report Contents</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SECTION_ORDER.map((s) => (
                <label key={s} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm">
                  <input type="checkbox" checked={sections.includes(s)} onChange={() => toggle(s)} className="h-4 w-4" />
                  {SECTION_LABELS[s]}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Excel puts each part on its own sheet; PDF starts each part on a new page.</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={!!busy}>Cancel</Button>
          <Button variant="outline" onClick={() => void run("pdf")} loading={busy === "pdf"} disabled={!!busy}><FileText className="mr-1.5 h-4 w-4" />PDF</Button>
          <Button onClick={() => void run("xlsx")} loading={busy === "xlsx"} disabled={!!busy}><Download className="mr-1.5 h-4 w-4" />Excel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
