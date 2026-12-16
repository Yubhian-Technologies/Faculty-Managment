"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import { isDeletable, isEditable, isReRequestable } from "@/lib/eventRequests/rules";
import { budgetTotal, EVENT_SCOPE_LABELS, EVENT_TYPE_LABELS, type EventRequest } from "@/lib/eventRequests/types";
import { programTypeText, resourcePersons } from "@/lib/eventRequests/report";
import { roleOf } from "@/lib/eventRequests/role";
import {
  CERTIFICATION_TYPE_LABELS, TRAINING_BENEFICIARY_TYPE_LABELS, TRAINING_PARTICIPATION_ROLE_LABELS, TRAINING_PROGRAM_MODE_LABELS,
} from "@/types";
import { useWorkContext } from "@/hooks/useWorkContext";
import { canDecideAsActiveRole } from "@/lib/eventRequests/workingAs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { verifyClosure } from "./api";
import { ClosureDialog } from "./ClosureDialog";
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

export function RequestCard({ request, viewerUid, canDecide, collegeId, onDecide, onWithdraw, onEdit, onDelete, onChanged }: {
  request: EventRequest;
  viewerUid: string;
  /** Show Approve / Reject (the inbox, for a request waiting at this person's level). */
  canDecide: boolean;
  /** Set for Accounts only: it verifies event closures. */
  collegeId?: string;
  onDecide: (request: EventRequest, action: "APPROVE" | "REJECT") => void;
  onWithdraw: (request: EventRequest) => void;
  onEdit: (request: EventRequest) => void;
  onDelete: (request: EventRequest) => void;
  onChanged: () => void;
}) {
  const p = request.payload;
  const t = p.training;
  const role = roleOf(request);
  const mine = request.requesterUid === viewerUid;
  const today = todayIST();
  const [planOpen, setPlanOpen] = useState(false);
  const [closureOpen, setClosureOpen] = useState(false);
  const { active, contexts } = useWorkContext();
  const stage = request.chain[request.stageIndex];
  // Someone holding HOD and Principal roles switches "Working as" between the two stages.
  const roleOk = !!collegeId || canDecideAsActiveRole(stage, active, contexts.map((c) => c.key));
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [verifying, setVerifying] = useState(false);
  async function verify(action: "VERIFY" | "RETURN") {
    if (action === "RETURN" && !reason.trim()) { toast({ variant: "destructive", title: "Give a reason for returning the closure." }); return; }
    setVerifying(true);
    try {
      await verifyClosure(request.id, collegeId!, action, reason.trim() || undefined);
      toast({ variant: "success", title: action === "VERIFY" ? "Closure verified." : "Closure returned." });
      onChanged();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to update the closure" });
    } finally {
      setVerifying(false);
    }
  }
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
            {!!p.reRequests && <Badge variant="outline" className="text-xs rounded-md">Re-Request{p.reRequests > 1 ? ` ×${p.reRequests}` : ""}</Badge>}
            <StatusBadge request={request} />
          </div>
        </div>

        <Route request={request} />
        {p.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{p.description}</p>}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2 sm:text-sm">
          {!mine && <Fact label="Faculty">{request.requesterName} ({p.department})</Fact>}
          {t && <Fact label="Type of Program">{programTypeText(request)}</Fact>}
          {p.eventScope && <Fact label="National / International">{EVENT_SCOPE_LABELS[p.eventScope]}</Fact>}
          {role && <Fact label="Participated or Conducted">{TRAINING_PARTICIPATION_ROLE_LABELS[role]}</Fact>}
          {t?.certificationType && <Fact label="Certification Type">{CERTIFICATION_TYPE_LABELS[t.certificationType]}</Fact>}
          {t?.numberOfWeeks !== undefined && <Fact label="Number of Weeks">{t.numberOfWeeks}</Fact>}
          {t?.modeOfTheProgram && <Fact label="Mode of the Program">{TRAINING_PROGRAM_MODE_LABELS[t.modeOfTheProgram]}</Fact>}
          {t?.beneficiaries && <Fact label="Beneficiaries">{TRAINING_BENEFICIARY_TYPE_LABELS[t.beneficiaries]} · {t.totalCount ?? 0}</Fact>}
          {!!t?.coConductingFaculty?.length && <Fact label="Co-Conducting Faculty">{t.coConductingFaculty.map((c) => `${c.name} (${c.department})`).join(", ")}</Fact>}
          {!!resourcePersons(request).length && <Fact label="Resource Persons">{resourcePersons(request).join("; ")}</Fact>}
          {t?.remark && <Fact label="Remark">{t.remark}</Fact>}
          {t?.otherDetails && <Fact label="Other Details">{t.otherDetails}</Fact>}
          {p.brochureUrl && (
            <Fact label="Brochure">
              <a href={p.brochureUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">View <ExternalLink className="h-3 w-3" /></a>
            </Fact>
          )}
          {/* Requests raised before the profile fields replaced these. */}
          {p.targetAudience && <Fact label="Target Audience">{p.targetAudience}</Fact>}
          {!!p.budgetItems?.length && <Fact label="Total Budget">Rs. {budgetTotal(p.budgetItems).toLocaleString("en-IN")} ({p.budgetItems.map((b) => `${b.particulars}: Rs. ${b.amount.toLocaleString("en-IN")}`).join("; ")})</Fact>}
          {p.budget !== undefined && <Fact label="Budget">Rs. {p.budget.toLocaleString("en-IN")}</Fact>}
          {p.purpose && <Fact label="Purpose">{p.purpose}</Fact>}
          {p.expectedOutcomes && <Fact label="Expected Outcomes">{p.expectedOutcomes}</Fact>}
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

        {p.closure && (
          <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs sm:text-sm">
            <p className="font-medium">Event Closure <span className="font-normal text-muted-foreground">· sent {when(p.closure.submittedAt)} · {p.closure.status === "PENDING" ? "waiting for Accounts to verify" : p.closure.status === "RETURNED" ? `returned by ${p.closure.returnedByName ?? "Accounts"}` : `verified by ${p.closure.verifiedByName ?? "Accounts"} · added to the faculty profile`}</span></p>
            {p.closure.status === "RETURNED" && <p className="text-destructive">{p.closure.returnReason}</p>}
            <dl className="space-y-1">
              {p.closure.travelAllowance !== undefined && <Fact label="Travel Allowance">Rs. {p.closure.travelAllowance.toLocaleString("en-IN")}</Fact>}
              {p.closure.dailyAllowance !== undefined && <Fact label="Daily Allowance">Rs. {p.closure.dailyAllowance.toLocaleString("en-IN")}</Fact>}
              {!!p.closure.bills?.length && <Fact label="Bills">{p.closure.bills.map((b, i) => (
                <span key={i} className="mr-3 inline-block">{b.particulars} (Rs. {b.amount.toLocaleString("en-IN")}){b.proofUrl && <> <a href={b.proofUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">View Bill <ExternalLink className="h-3 w-3" /></a></>}</span>
              ))}</Fact>}
              <Fact label="Outcomes">{p.closure.outcomes}</Fact>
              <Fact label="Certificate"><a href={p.closure.certificateUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">View <ExternalLink className="h-3 w-3" /></a></Fact>
            </dl>
            {canDecide && collegeId && p.closure.status === "PENDING" && (
              <div className="space-y-2 pt-1">
                {returning && <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for returning" aria-label="Reason for returning" />}
                <div className="flex gap-2">
                  {!returning && <Button size="sm" disabled={verifying} onClick={() => void verify("VERIFY")}>Verify Closure</Button>}
                  <Button size="sm" variant="outline" disabled={verifying} onClick={() => (returning ? void verify("RETURN") : setReturning(true))}>{returning ? "Send Back" : "Return"}</Button>
                  {returning && <Button size="sm" variant="ghost" onClick={() => setReturning(false)}>Cancel</Button>}
                </div>
              </div>
            )}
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
          {canDecide && request.status === "PENDING" && roleOk && (
            <>
              <Button size="sm" onClick={() => onDecide(request, "APPROVE")}>Approve</Button>
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => onDecide(request, "REJECT")}>Reject</Button>
            </>
          )}
          {/* Until the HOD acts the faculty member can still change their mind: edit or delete. After that, withdraw. */}
          {mine && (isEditable(request) || isReRequestable(request)) && <Button size="sm" variant="outline" onClick={() => onEdit(request)}>{isReRequestable(request) ? "Edit (Re-Request)" : "Edit"}</Button>}
          {mine && isDeletable(request) && <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => onDelete(request)}>Delete</Button>}
          {mine && request.status === "PENDING" && !isEditable(request) && <Button size="sm" variant="outline" onClick={() => onWithdraw(request)}>Withdraw</Button>}
          {mine && approved && !eventOver && !p.closure && <Button size="sm" onClick={() => setPlanOpen(true)}>{p.plan ? "Edit Work Adjustment Plan" : "Add Work Adjustment Plan"}</Button>}
          {mine && approved && eventOver && (!p.closure || p.closure.status === "RETURNED") && <Button size="sm" onClick={() => setClosureOpen(true)}>{p.closure ? "Correct Closure" : "Close Event"}</Button>}
        </div>
      </CardContent>

      {mine && approved && <WorkPlanDialog request={request} open={planOpen} onOpenChange={setPlanOpen} onSaved={onChanged} />}
      {mine && approved && <ClosureDialog request={request} open={closureOpen} onOpenChange={setClosureOpen} onSaved={onChanged} />}
    </Card>
  );
}
