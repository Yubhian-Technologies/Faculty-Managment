"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink, MessageSquareReply, Star, XCircle, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { ROLE_LABELS, type UserRole } from "@/types";
import { formatDateTime } from "@/lib/utils";
import { BUG_REPORT_STATUS_LABELS, FEEDBACK_RATING_LABELS, type BugReport } from "@/lib/bugReports/types";
import { canMoveTo, needsFeedback } from "@/lib/bugReports/rules";
import { sendFeedback, updateReportStatus } from "./api";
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

// Five stars, each a button; the chosen count is also said in words.
function StarRating({ value, onChange, disabled }: { value: number; onChange?: (n: number) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-1" role={onChange ? "radiogroup" : undefined} aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= value;
        const star = <Star className={`size-5 ${on ? "fill-amber-400 text-amber-400" : "text-muted-foreground"}`} />;
        return onChange ? (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} - ${FEEDBACK_RATING_LABELS[n]}`} disabled={disabled}
            className="rounded-md p-1 hover:bg-accent disabled:opacity-50" onClick={() => onChange(n)}>{star}</button>
        ) : <span key={n}>{star}</span>;
      })}
      {value > 0 && <span className="ml-1 text-sm text-muted-foreground">{FEEDBACK_RATING_LABELS[value]}</span>}
    </div>
  );
}

// The reporter's answer to a resolution: fixed or not, a rating, a comment (needed when it is not fixed).
function FeedbackForm({ report, onChanged }: { report: BugReport; onChanged: (updated: BugReport) => void }) {
  const [fixed, setFixed] = useState<boolean | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const commentNeeded = fixed === false && comment.trim().length < 5;
  const ready = fixed !== null && rating > 0 && !commentNeeded;

  async function submit() {
    if (fixed === null) return;
    setBusy(true);
    try {
      const updated = await sendFeedback(report.id, { fixed, rating, comment: comment.trim() || undefined });
      toast({ variant: "success", title: fixed ? "Feedback sent." : "Feedback sent. The report is reopened." });
      onChanged(updated);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to send the feedback." });
    } finally {
      setBusy(false);
    }
  }

  const choice = (value: boolean, label: string, Icon: typeof CheckCircle2) => (
    <button type="button" disabled={busy} onClick={() => setFixed(value)} aria-pressed={fixed === value}
      className={`flex flex-1 items-center justify-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50 ${fixed === value ? "border-primary bg-primary/10 text-primary" : ""}`}>
      <Icon className="size-4" />{label}
    </button>
  );

  return (
    <div className="space-y-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
      <div>
        <p className="text-base font-medium">How Was It Resolved?</p>
        <p className="text-sm text-muted-foreground">Check the page again and tell us whether the problem is gone.</p>
      </div>
      <div className="space-y-2">
        <Label>Is the problem fixed? *</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          {choice(true, "Yes, It Is Fixed", CheckCircle2)}
          {choice(false, "No, It Is Still There", XCircle)}
        </div>
      </div>
      <div className="space-y-2">
        <Label>How was the problem handled? *</Label>
        <StarRating value={rating} onChange={setRating} disabled={busy} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="feedback-comment">Comment{fixed === false ? " *" : " (optional)"}</Label>
        <Textarea id="feedback-comment" rows={2} maxLength={1000} value={comment} disabled={busy}
          placeholder={fixed === false ? "What is still wrong?" : "Anything else you want to tell us"}
          onChange={(e) => setComment(e.target.value)} />
        {fixed === false && <p className="text-xs text-muted-foreground">Sending this reopens the report so it is looked at again.</p>}
      </div>
      <div className="flex justify-end">
        <Button loading={busy} disabled={!ready || busy} onClick={() => void submit()}>Send Feedback</Button>
      </div>
    </div>
  );
}

// One report in full: screenshot, the details, who raised it, its history. The Super Admin also moves it along here;
// marking it Resolved needs a reply to the person who raised it, who is then asked for feedback.
export function ReportDetailDialog({ report, canManage, canGiveFeedback = false, onClose, onChanged }: { report: BugReport | null; canManage: boolean; canGiveFeedback?: boolean; onClose: () => void; onChanged: (updated: BugReport) => void }) {
  const [remark, setRemark] = useState("");
  const [reply, setReply] = useState("");
  const [resolving, setResolving] = useState(false);
  const [busy, setBusy] = useState<"IN_PROGRESS" | "RESOLVED" | null>(null);

  async function move(status: "IN_PROGRESS" | "RESOLVED") {
    if (!report) return;
    setBusy(status);
    try {
      const note = (status === "RESOLVED" ? reply : remark).trim();
      const updated = await updateReportStatus(report.id, status, note || undefined);
      toast({ variant: "success", title: status === "RESOLVED" ? "Report resolved. Your reply was sent." : "Report marked In Progress." });
      setRemark(""); setReply(""); setResolving(false);
      onChanged(updated);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the report." });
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


            {report.feedback && (
              <div className="space-y-2 rounded-xl border bg-muted p-4">
                <p className="text-sm font-medium">Feedback from {report.reporterName}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${report.feedback.fixed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>
                    {report.feedback.fixed ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}{report.feedback.fixed ? "Fixed" : "Not Fixed"}
                  </span>
                  <StarRating value={report.feedback.rating} />
                </div>
                {report.feedback.comment && <p className="whitespace-pre-wrap break-words text-sm">{report.feedback.comment}</p>}
                <p className="text-xs text-muted-foreground">{formatDateTime(new Date(report.feedback.at))}</p>
              </div>
            )}


            <div>
              <p className="mb-2 text-sm font-medium">History</p>
              <ol className="space-y-2 border-l pl-4">
                {report.history.map((h, i) => (
                  <li key={i} className="text-sm">
                    <span className="font-medium">{h.action === "SUBMITTED" ? "Submitted" : h.action === "FEEDBACK" ? "Feedback" : BUG_REPORT_STATUS_LABELS[h.action]}</span>
                    <span className="text-muted-foreground"> · {h.byName} · {formatDateTime(new Date(h.at))}</span>
                    {h.remark && <p className="text-muted-foreground">{h.remark}</p>}
                  </li>
                ))}
              </ol>
            </div>

            {canGiveFeedback && needsFeedback(report) && <FeedbackForm report={report} onChanged={onChanged} />}

            {canManage && resolving && canMoveTo(report.status, "RESOLVED") && (
              <div className="space-y-2 border-t pt-4">
                <Label htmlFor="report-reply">Reply to {report.reporterName} *</Label>
                <p className="text-xs text-muted-foreground">Tell them how the problem was resolved. They get it as a notification and are asked whether it is fixed.</p>
                <Textarea id="report-reply" rows={3} maxLength={1000} autoFocus value={reply} disabled={!!busy}
                  placeholder="e.g. The Save button now saves the student's details. Refresh the page and try again."
                  onChange={(e) => setReply(e.target.value)} />
                {reply.trim().length > 0 && reply.trim().length < 5 && <p className="text-xs text-destructive">Write at least 5 characters.</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" disabled={!!busy} onClick={() => { setResolving(false); setReply(""); }}>Cancel</Button>
                  <Button loading={busy === "RESOLVED"} disabled={!!busy || reply.trim().length < 5} onClick={() => void move("RESOLVED")}>
                    <MessageSquareReply className="mr-2 size-4" />Resolve and Send Reply
                  </Button>
                </div>
              </div>
            )}

            {canManage && !resolving && (canMoveTo(report.status, "IN_PROGRESS") || canMoveTo(report.status, "RESOLVED")) && (
              <div className="space-y-2 border-t pt-4">
                {canMoveTo(report.status, "IN_PROGRESS") && (
                  <>
                    <Label htmlFor="report-remark">Note for In Progress (optional, shown in the history)</Label>
                    <Textarea id="report-remark" rows={2} maxLength={1000} value={remark} onChange={(e) => setRemark(e.target.value)} />
                  </>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  {canMoveTo(report.status, "IN_PROGRESS") && <Button variant="outline" loading={busy === "IN_PROGRESS"} disabled={!!busy} onClick={() => void move("IN_PROGRESS")}>Mark In Progress</Button>}
                  {canMoveTo(report.status, "RESOLVED") && <Button disabled={!!busy} onClick={() => setResolving(true)}>Mark Resolved</Button>}
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
