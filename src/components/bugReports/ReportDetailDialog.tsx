"use client";

import { useState } from "react";
import { ExternalLink, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { ROLE_LABELS, type UserRole } from "@/types";
import { formatDateTime } from "@/lib/utils";
import { BUG_REPORT_STATUS_LABELS, type BugReport } from "@/lib/bugReports/types";
import { canMoveTo } from "@/lib/bugReports/rules";
import { updateReportStatus } from "./api";
import { ReportStatusBadge } from "./ReportStatusBadge";

const roleLabel = (role: string) => ROLE_LABELS[role as UserRole] ?? role;

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
const ZOOM_STEP = 0.5;

// The screenshot with zoom in / out. At 100% the whole image fits; zoomed in, the box scrolls to move around it.
function ZoomableScreenshot({ url }: { url: string }) {
  const [zoom, setZoom] = useState(ZOOM_MIN);
  return (
    <div className="space-y-2">
      <div className="flex h-[60vh] overflow-auto rounded-md border bg-muted/30">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Screenshot of the problem" className="m-auto max-w-none object-contain"
          style={{ height: `${zoom * 100}%`, width: `${zoom * 100}%` }} />
      </div>
      <div className="flex items-center justify-center gap-2">
        <Button type="button" variant="outline" size="sm" aria-label="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_STEP))}><ZoomOut className="h-4 w-4" /></Button>
        <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
        <Button type="button" variant="outline" size="sm" aria-label="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP))}><ZoomIn className="h-4 w-4" /></Button>
        <Button type="button" variant="outline" size="sm" disabled={zoom === ZOOM_MIN} onClick={() => setZoom(ZOOM_MIN)}>Reset</Button>
        <Button variant="outline" size="sm" asChild><a href={url} target="_blank" rel="noreferrer">Open Full Screenshot<ExternalLink className="ml-1 h-3.5 w-3.5" /></a></Button>
      </div>
    </div>
  );
}

// One report in full: screenshot, the details, who raised it, its history. The Super Admin also moves it along here.
export function ReportDetailDialog({ report, canManage, onClose, onChanged }: { report: BugReport | null; canManage: boolean; onClose: () => void; onChanged: (updated: BugReport) => void }) {
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState<"IN_PROGRESS" | "RESOLVED" | null>(null);

  async function move(status: "IN_PROGRESS" | "RESOLVED") {
    if (!report) return;
    setBusy(status);
    try {
      const updated = await updateReportStatus(report.id, status, remark.trim() || undefined);
      toast({ variant: "success", title: status === "RESOLVED" ? "Report resolved." : "Report marked In Progress." });
      setRemark("");
      onChanged(updated);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the report" });
    } finally {
      setBusy(null);
    }
  }

  const fact = (label: string, value: string) => (
    <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm">{value || "-"}</dd></div>
  );

  return (
    <Dialog open={!!report} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        {report && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6">{report.title}</DialogTitle>
              <DialogDescription asChild><div className="flex items-center gap-2"><ReportStatusBadge status={report.status} /><span>{formatDateTime(new Date(report.createdAt))}</span></div></DialogDescription>
            </DialogHeader>

            <ZoomableScreenshot key={report.id} url={report.screenshotUrl} />

            <dl className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Page Address</dt>
                <dd className="break-all text-sm">
                  {/^https?:\/\//i.test(report.url)
                    ? <a href={report.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{report.url}<ExternalLink className="h-3 w-3 shrink-0" /></a>
                    : report.url}
                </dd>
              </div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Description</dt><dd className="whitespace-pre-wrap break-words text-sm">{report.description}</dd></div>
              {fact("Reported By", report.reporterName)}
              {fact("Role", roleLabel(report.reporterRole))}
              {fact(report.reporterIdLabel || "Regd. No / Employee ID", report.reporterIdNumber)}
              {fact("Login", report.reporterEmail)}
              {fact("College", report.collegeName)}
            </dl>

            <div>
              <p className="mb-2 text-sm font-medium">History</p>
              <ol className="space-y-2 border-l pl-4">
                {report.history.map((h, i) => (
                  <li key={i} className="text-sm">
                    <span className="font-medium">{h.action === "SUBMITTED" ? "Submitted" : BUG_REPORT_STATUS_LABELS[h.action]}</span>
                    <span className="text-muted-foreground"> · {h.byName} · {formatDateTime(new Date(h.at))}</span>
                    {h.remark && <p className="text-muted-foreground">{h.remark}</p>}
                  </li>
                ))}
              </ol>
            </div>

            {canManage && (canMoveTo(report.status, "IN_PROGRESS") || canMoveTo(report.status, "RESOLVED")) && (
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="report-remark">Note (optional, shown in the history and to the person who reported it)</Label>
                <Textarea id="report-remark" rows={2} maxLength={1000} value={remark} onChange={(e) => setRemark(e.target.value)} />
                <div className="flex flex-wrap justify-end gap-2">
                  {canMoveTo(report.status, "IN_PROGRESS") && <Button variant="outline" loading={busy === "IN_PROGRESS"} disabled={!!busy} onClick={() => void move("IN_PROGRESS")}>Mark In Progress</Button>}
                  {canMoveTo(report.status, "RESOLVED") && <Button loading={busy === "RESOLVED"} disabled={!!busy} onClick={() => void move("RESOLVED")}>Mark Resolved</Button>}
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
