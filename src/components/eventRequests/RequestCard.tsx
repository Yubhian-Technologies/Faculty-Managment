"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import { isEditable } from "@/lib/eventRequests/rules";
import { EVENT_TYPE_LABELS, type EventRequest } from "@/lib/eventRequests/types";
import { ReportDialog } from "./ReportDialog";
import { Route, StatusBadge, stageLabel } from "./statusBadge";
import { WorkPlanDialog } from "./WorkPlanDialog";

const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const HISTORY_VERB: Record<string, string> = {
  SUBMIT: "raised the request", APPROVE: "approved", REJECT: "rejected", CANCEL: "withdrew the request",
  REVOKE: "revoked the approval", SKIP: "(skipped)", ESCALATE: "moved the request up",
};

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex min-w-0 gap-1.5">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words font-medium text-foreground">{children}</dd>
  </div>
);

export function RequestCard({ request, viewerUid, canDecide, onDecide, onWithdraw, onEdit, onDelete, onChanged }: {
  request: EventRequest;
  viewerUid: string;
  /** Show Approve / Reject (the inbox, for a request waiting at this person's level). */
  canDecide: boolean;
  onDecide: (request: EventRequest, action: "APPROVE" | "REJECT") => void;
  onWithdraw: (request: EventRequest) => void;
  onEdit: (request: EventRequest) => void;
  onDelete: (request: EventRequest) => void;
  onChanged: () => void;
}) {
  const p = request.payload;
  const mine = request.requesterUid === viewerUid;
  const today = todayIST();
  const [planOpen, setPlanOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const approved = request.status === "APPROVED";
  const eventOver = today > p.endDate;

  const edge = request.status === "APPROVED" ? "border-l-emerald-500" : request.status === "REJECTED" ? "border-l-red-500" : request.status === "PENDING" ? "border-l-amber-400" : "border-l-muted-foreground/30";

  return (
    <Card className={`overflow-hidden border border-l-4 shadow-xs ${edge}`}>
      <CardContent className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold sm:text-base">{p.title}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {p.startDate === p.endDate ? dmy(p.startDate) : `${dmy(p.startDate)} → ${dmy(p.endDate)}`} · {p.venue}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
            <Badge variant="secondary" className="text-xs rounded-md">{EVENT_TYPE_LABELS[p.eventType ?? "EXTERNAL"]}</Badge>
            <StatusBadge request={request} />
          </div>
        </div>

        <Route request={request} />
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{p.description}</p>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2 sm:text-sm">
          {!mine && <Fact label="Faculty">{request.requesterName} ({p.department})</Fact>}
          {p.eventType === "INTERNAL" ? (
            <>
              <Fact label="Target Audience">{p.targetAudience}</Fact>
              <Fact label="Accommodation">{p.accommodation ? "Needed" : "Not needed"}</Fact>
              <Fact label="Budget">{p.budget !== undefined ? `Rs. ${p.budget.toLocaleString("en-IN")}` : "-"}</Fact>
            </>
          ) : (
            <>
              <Fact label="Registration Fee">{p.registrationFee ? `Rs. ${p.registrationFee.toLocaleString("en-IN")}` : "None"}</Fact>
              <Fact label="Purpose">{p.purpose}</Fact>
            </>
          )}
          <Fact label="Expected Outcomes">{p.expectedOutcomes}</Fact>
          {p.brochureUrl && (
            <Fact label="Brochure">
              <a href={p.brochureUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">View <ExternalLink className="h-3 w-3" /></a>
            </Fact>
          )}
        </dl>

        {p.plan && (
          <div className="rounded-lg border bg-muted/30 p-3 text-xs sm:text-sm">
            <p className="font-medium">Work Adjustment Plan <span className="font-normal text-muted-foreground">· sent {when(p.plan.submittedAt)}</span></p>
            {p.plan.entries.length === 0 ? <p className="mt-1 text-muted-foreground">No classes needed cover.</p> : (
              <ul className="mt-1 space-y-0.5">
                {p.plan.entries.map((e) => (
                  <li key={`${e.date}|${e.timetableSlotId}`}>
                    {dmy(e.date)} · Period {e.periodNumber} · {e.subjectName}{e.sectionName ? ` (${e.sectionName})` : ""} → <span className="font-medium">{e.substituteFacultyName}</span>
                  </li>
                ))}
              </ul>
            )}
            {p.plan.note && <p className="mt-1 text-muted-foreground">{p.plan.note}</p>}
          </div>
        )}

        {p.report && (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs sm:text-sm">
            <p className="font-medium">Participation Report <span className="font-normal text-muted-foreground">· sent {when(p.report.submittedAt)}</span></p>
            <dl className="space-y-1">
              <Fact label="Summary">{p.report.summary}</Fact>
              <Fact label="Key Learnings">{p.report.keyLearnings}</Fact>
              <Fact label="Connections">{p.report.connections}</Fact>
              <Fact label="Outcomes">{p.report.outcomes}</Fact>
            </dl>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {p.report.photos.map((url, i) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="aspect-square overflow-hidden rounded-md border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Event photograph ${i + 1}`} className="h-full w-full object-cover" />
                </a>
              ))}
            </div>
          </div>
        )}

        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Approval history ({request.history.length})</summary>
          <ol className="mt-2 space-y-1.5 border-l pl-3">
            {request.history.map((h, i) => (
              <li key={i}>
                <span className="font-medium">{h.actorName}</span> {HISTORY_VERB[h.action] ?? h.action}{h.stage ? ` at ${stageLabel(h.stage)}` : ""}
                <span className="text-muted-foreground"> · {when(h.at)}</span>
                {h.remark && <p className="text-muted-foreground">&ldquo;{h.remark}&rdquo;</p>}
              </li>
            ))}
          </ol>
        </details>

        <div className="flex flex-wrap gap-2">
          {canDecide && request.status === "PENDING" && (
            <>
              <Button size="sm" onClick={() => onDecide(request, "APPROVE")}>Approve</Button>
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => onDecide(request, "REJECT")}>Reject</Button>
            </>
          )}
          {/* Until the HOD acts the faculty member can still change their mind: edit or delete. After that, withdraw. */}
          {mine && isEditable(request) && (
            <>
              <Button size="sm" variant="outline" onClick={() => onEdit(request)}>Edit</Button>
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => onDelete(request)}>Delete</Button>
            </>
          )}
          {mine && request.status === "PENDING" && !isEditable(request) && <Button size="sm" variant="outline" onClick={() => onWithdraw(request)}>Withdraw</Button>}
          {mine && approved && !eventOver && <Button size="sm" onClick={() => setPlanOpen(true)}>{p.plan ? "Edit Work Adjustment Plan" : "Add Work Adjustment Plan"}</Button>}
          {mine && approved && eventOver && <Button size="sm" onClick={() => setReportOpen(true)}>{p.report ? "Edit Participation Report" : "Submit Participation Report"}</Button>}
        </div>
      </CardContent>

      {mine && approved && <WorkPlanDialog request={request} open={planOpen} onOpenChange={setPlanOpen} onSaved={onChanged} />}
      {mine && approved && <ReportDialog request={request} open={reportOpen} onOpenChange={setReportOpen} onSaved={onChanged} />}
    </Card>
  );
}
