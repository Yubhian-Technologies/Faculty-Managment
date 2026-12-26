"use client";

// One permission request, in reading order: who is applying, the event, where it stands (Permission and
// Verification apart), what is still needed, then approval and history.

import { useId, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Clock, ExternalLink, FileText, FileUp, MinusCircle, RefreshCw, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { istDateKey } from "@/lib/attendance/istTime";
import { cardStatus, type StatusLine } from "@/lib/studentPermissions/cardStatus";
import { actionsFor, type ActionButton, type Tone } from "@/lib/studentPermissions/lifecycle";
import { dmy, formatDateTime } from "@/lib/utils";
import type { ListView, PermissionRequestView } from "./api";
import { EVENT_LOCATION_LABELS } from "./eventFields";
import { formatPeriods, stageLabel, StatusBadge, TONE_CLASS } from "./statusBadge";
import type { PendingAction } from "./useRequestActionDialog";

const HISTORY_VERB: Record<string, string> = {
  SUBMIT: "raised request",
  APPROVE: "approved",
  REJECT: "rejected",
  CANCEL: "withdrew request",
  REVOKE: "revoked approval",
  SKIP: "(skipped)",
  ESCALATE: "moved the request up (no answer in time)",
  EDIT: "edited the request",
  RETURN: "sent it back for correction",
  RESUBMIT: "resubmitted it",
  DOCUMENT: "added documents",
};

/** Actions that belong to the proof requirement; the rest sit in the footer. */
const PROOF_ACTIONS = new Set(["SUBMIT_PROOF", "VERIFY_PROOF", "RETURN_PROOF", "REJECT_PROOF", "MARK_DOCS_RECEIVED"]);

const TONE_ICON: Record<Tone, typeof Check> = { success: CheckCircle2, warning: Clock, danger: XCircle, info: Clock, neutral: MinusCircle };
const TONE_TEXT: Record<Tone, string> = { success: "text-emerald-800", warning: "text-amber-800", danger: "text-red-800", info: "text-primary", neutral: "text-foreground" };

const LINK = "rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Route({ request }: { request: PermissionRequestView }) {
  const skipped = new Set(request.history.filter((h) => h.action === "SKIP").map((h) => h.stage));
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Approval route">
      {request.chain.map((stage, i) => {
        const done = request.status === "APPROVED" || request.status === "REVOKED" || i < request.stageIndex;
        const current = request.status === "PENDING" && i === request.stageIndex;
        return (
          <li key={stage} className="flex items-center gap-2">
            {i > 0 && <span className="text-muted-foreground" aria-hidden>→</span>}
            <span className={`inline-flex items-center gap-1 ${current ? "font-medium text-primary" : done ? "text-foreground" : "text-muted-foreground"}`} aria-current={current ? "step" : undefined}>
              {done && !skipped.has(stage) && <Check className="size-3" aria-hidden />}
              {stageLabel(stage)}
              {skipped.has(stage) ? " (skipped)" : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="space-y-3 border-t p-4" aria-labelledby={id}>
      <h4 id={id} className="text-sm font-medium text-foreground">{title}</h4>
      {children}
    </section>
  );
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

function StatusItem({ label, status }: { label: string; status: StatusLine }) {
  const Icon = TONE_ICON[status.tone];
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <span className={`flex items-center gap-2 text-base font-semibold ${TONE_TEXT[status.tone]}`}>
          <Icon className="size-5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{status.value}</span>
        </span>
        <span className="mt-1 block break-words text-sm text-muted-foreground">{status.detail}</span>
      </dd>
    </div>
  );
}

function Documents({ files }: { files: { url: string; name: string }[] }) {
  return (
    <ul className="space-y-1">
      {files.map((f) => (
        <li key={f.url}>
          <a href={f.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.name} in a new tab`}
            className={`flex min-h-10 min-w-0 items-center gap-2 text-sm hover:bg-accent sm:min-h-8 ${LINK}`}>
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate text-foreground" title={f.name}>{f.name}</span>
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-primary">Open<ExternalLink className="size-4" aria-hidden /></span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function RequestCard({
  request,
  view,
  viewerUid,
  overseer,
  onAct,
}: {
  request: PermissionRequestView;
  view: ListView;
  viewerUid: string;
  overseer: boolean;
  onAct: (p: NonNullable<PendingAction>) => void;
}) {
  const p = request.payload;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [allStudents, setAllStudents] = useState(false);
  const titleId = useId();
  const historyId = useId();
  const mine = request.requesterUid === viewerUid;
  // The College Office reads the whole college's requests, never acts on them.
  const viewOnly = useCollegeViewOnly();
  const actions = actionsFor(request, { view, mine, overseer, viewOnly });
  const proofActions = actions.filter((a) => PROOF_ACTIONS.has(a.action));
  const otherActions = actions.filter((a) => !PROOF_ACTIONS.has(a.action));

  const pending = request.status === "PENDING";
  const stage = request.chain[request.stageIndex];
  const s = cardStatus(request, { today: istDateKey(), mine, waitingFor: pending && stage ? stageLabel(stage) : undefined });
  const need = s.requirement;
  const single = p.students.length === 1 ? p.students[0] : null;
  const isInternship = p.groupId === "internship-training";
  const approval = [...request.history].reverse().find((h) => h.action === "APPROVE");
  const lastUpdate = request.history.at(-1);
  // Overall application status only: Permission and Verification are shown apart below.
  const overall = { status: request.status, chain: request.chain, stageIndex: request.stageIndex };
  const shownStudents = p.students.slice(0, allStudents ? undefined : 5);

  const button = (a: ActionButton, quiet: boolean) => (
    <Button
      key={a.action}
      size="sm"
      variant={a.variant === "primary" ? "default" : a.action === "CANCEL" && quiet ? "ghost" : "outline"}
      className={[
        "min-h-10 w-full sm:min-h-9 sm:w-auto",
        a.variant === "destructive" ? "text-destructive" : "",
        a.action === "CANCEL" && quiet ? "text-muted-foreground sm:mr-auto" : "",
      ].join(" ")}
      onClick={() => onAct({ request, action: a.action, needsRemark: a.needsRemark })}
    >
      {a.icon === "upload" && <FileUp className="size-4" aria-hidden />}
      {a.label}
    </Button>
  );
  // The next step first on a phone, last (right) on a desktop; withdrawal stays apart from it.
  const primaryLast = (list: ActionButton[]) => [...list].sort((a, b) => Number(a.variant === "primary") - Number(b.variant === "primary"));

  return (
    <Card className="overflow-hidden" aria-labelledby={titleId} role="article">
      {/* Who is applying comes first, then what for. */}
      <section className="space-y-3 p-4" aria-label="Application details">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium text-foreground">Application Details</h4>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Application</span>
            <StatusBadge request={overall} />
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          {single && (
            <>
              <Field label="Student Name">{single.name}</Field>
              <Field label="Regd. No"><span className="tabular-nums">{single.rollNumber || "Not given"}</span></Field>
              <Field label="Department">{single.department}</Field>
              <Field label="Class">{single.classLabel ?? `Year ${single.year}, Section ${single.section}`}</Field>
            </>
          )}
          {request.requesterType === "FACULTY" && <Field label="Raised By">{request.requesterName}</Field>}
        </dl>
        {!single && p.students.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground">Students ({p.students.length})</p>
            <ul className="divide-y">
              {shownStudents.map((st) => (
                <li key={st.id} className="flex flex-col py-2 text-sm sm:flex-row sm:justify-between sm:gap-3">
                  <span className="min-w-0 break-words text-foreground">{st.name} <span className="tabular-nums text-muted-foreground">{st.rollNumber}</span></span>
                  <span className="text-muted-foreground">{st.classLabel ?? `${st.department} · Year ${st.year}, Section ${st.section}`}</span>
                </li>
              ))}
            </ul>
            {p.students.length > 5 && (
              <button type="button" className={`min-h-10 text-sm text-primary hover:underline sm:min-h-8 ${LINK}`} onClick={() => setAllStudents((v) => !v)} aria-expanded={allStudents}>
                {allStudents ? "Show Fewer" : `Show All ${p.students.length}`}
              </button>
            )}
          </div>
        )}
      </section>

      <section className="space-y-3 border-t p-4" aria-labelledby={titleId}>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{p.otherCategory || p.categoryLabel}</p>
          <h3 id={titleId} className="break-words text-lg font-semibold tracking-tight text-foreground">{p.title}</h3>
          <p className="text-sm text-muted-foreground">
            {p.fromDate === p.toDate ? dmy(p.fromDate) : `${dmy(p.fromDate)} to ${dmy(p.toDate)}`} · {formatPeriods(p.periods, p.periodsByDate)}
          </p>
          {p.late && (
            <p className="mt-1 text-xs text-muted-foreground">
              {(p.noticeHours ?? 0) < 0 ? "Submitted after the start date had begun." : "Submitted with less notice than preferred."}
            </p>
          )}
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Field label={isInternship ? "Organization / Location" : "Place"}>{p.venue || "Not given"}</Field>
          {p.eventLocation && <Field label="Event Location">{EVENT_LOCATION_LABELS[p.eventLocation]}</Field>}
          {p.guideName && <Field label="Faculty Guide">{p.guideName}</Field>}
          <Field label="Description" wide><span className="whitespace-pre-wrap">{p.description}</span></Field>
        </dl>
      </section>

      <dl className="grid grid-cols-1 gap-4 border-t bg-muted p-4 sm:grid-cols-2" aria-label="Application status">
        <StatusItem label="Permission" status={s.permission} />
        {s.verification && <StatusItem label="Verification" status={s.verification} />}
      </dl>

      {pending && p.correction?.status === "OPEN" && (
        <div className={`border-t p-4 text-sm ${TONE_CLASS.warning}`} role="status">
          Sent back by {p.correction.requestedBy.name} for correction: {p.correction.remark}
        </div>
      )}

      {request.effectStatus === "FAILED" && (
        <div className={`flex flex-wrap items-center gap-2 border-t p-4 text-sm ${TONE_CLASS.danger}`} role="alert">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">Approved, but the attendance update did not complete. Covered periods still show as Permission.</span>
          {view !== "mine" && !viewOnly && (
            <Button size="sm" variant="outline" onClick={() => onAct({ request, action: "RETRY", needsRemark: false })}>
              <RefreshCw className="size-4" aria-hidden />
              Retry
            </Button>
          )}
        </div>
      )}

      {need && (
        <section className="space-y-3 border-t p-4" aria-label={need.title}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-base font-medium text-foreground">{need.title}</h4>
              <p className="text-sm text-muted-foreground">{need.detail}</p>
            </div>
            <Badge variant="outline" className={`rounded-md text-xs ${TONE_CLASS[need.tone]}`}>{need.status}</Badge>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
            <p className="text-sm">
              <span className="block text-xs text-muted-foreground">Submission Deadline</span>
              {need.dueDate ? (
                <span className={`font-semibold tabular-nums ${need.overdue ? "text-red-800" : "text-foreground"}`}>
                  {dmy(need.dueDate)}
                  {need.daysLeft !== undefined && s.state !== "PROOF_SUBMITTED" && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      {need.daysLeft === 0 ? "Due today" : `${need.daysLeft} day${need.daysLeft === 1 ? "" : "s"} left`}
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-foreground">No deadline set</span>
              )}
            </p>
            {proofActions.length > 0 && <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">{primaryLast(proofActions).map((a) => button(a, false))}</div>}
          </div>
        </section>
      )}

      {!!p.afterProof?.files?.length && (
        <Section title="Submitted Proof">
          <Documents files={p.afterProof.files} />
        </Section>
      )}

      <Section title="Approval">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Field label="Approving Authority">{stageLabel(approval?.stage ?? stage ?? request.chain.at(-1) ?? "")}, {request.scope}</Field>
          {approval && <Field label="Approved By">{approval.actorName} on {formatDateTime(new Date(approval.at))}</Field>}
        </dl>
        {request.chain.length > 1 && <Route request={request} />}
        {pending && request.escalateAt && (
          <p className="text-xs text-muted-foreground">
            If nobody decides by <span className="font-medium text-foreground">{formatDateTime(new Date(request.escalateAt))}</span>, it moves up to {stageLabel(request.chain[request.stageIndex + 1])}.
          </p>
        )}
        {p.proof.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground">Uploaded Documents</p>
            <Documents files={p.proof} />
          </div>
        )}
      </Section>

      <div className="border-t">
        <button type="button" className={`flex min-h-10 w-full items-center gap-2 px-4 text-left text-sm hover:bg-accent ${LINK} focus-visible:ring-inset`}
          onClick={() => setHistoryOpen((o) => !o)} aria-expanded={historyOpen} aria-controls={historyId}>
          <ChevronDown className={`size-4 shrink-0 transition-transform ${historyOpen ? "rotate-180" : ""}`} aria-hidden />
          <span className="font-medium text-foreground">History</span>
          <span className="min-w-0 text-xs text-muted-foreground">
            {request.history.length} update{request.history.length === 1 ? "" : "s"}
            {lastUpdate && `, last on ${formatDateTime(new Date(lastUpdate.at))}`}
          </span>
        </button>
        <ol id={historyId} hidden={!historyOpen} className="space-y-2 px-4 pb-4 text-sm" aria-label="Request history">
          {request.history.length === 0 && <li className="text-muted-foreground">No history recorded yet.</li>}
          {request.history.map((h, i) => (
            <li key={i} className="min-w-0 break-words">
              <span className="font-medium text-foreground">{h.actorName}</span> {HISTORY_VERB[h.action] ?? h.action}
              {h.stage ? ` as ${stageLabel(h.stage)}` : ""}
              <span className="block text-xs text-muted-foreground">
                {formatDateTime(new Date(h.at))}
                {h.remark ? `. "${h.remark}"` : ""}
              </span>
            </li>
          ))}
        </ol>
      </div>

      {(otherActions.length > 0 || (!need && proofActions.length > 0)) && (
        <footer className="flex flex-col-reverse gap-2 border-t p-4 sm:flex-row sm:flex-wrap sm:justify-end">
          {primaryLast(need ? otherActions : actions).map((a) => button(a, true))}
        </footer>
      )}
    </Card>
  );
}
