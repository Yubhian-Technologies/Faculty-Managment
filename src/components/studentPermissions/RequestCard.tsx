"use client";

// One permission request, in reading order: who is applying, the event, where it stands (Permission and
// Verification apart), what is still needed, then approval and history.

import { isEffectStuck } from "@/lib/approvals/types";
import { useId, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronDown, Clock, ExternalLink, FileText, FileUp, Info, MinusCircle, RefreshCw, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { istDateKey } from "@/lib/attendance/istTime";
import { cardStatus, type StatusLine } from "@/lib/studentPermissions/cardStatus";
import { actionsFor, type ActionButton, type Tone } from "@/lib/studentPermissions/lifecycle";
import { dmy, formatDateTime } from "@/lib/utils";
import { proofHref } from "@/lib/studentPermissions/proofHref";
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
  PROOF_SUBMIT: "uploaded proof",
  PROOF_VERIFY: "accepted the proof",
  PROOF_RETURN: "returned the proof",
  PROOF_REJECT: "rejected the proof",
};

/** Actions that belong to the proof requirement; the rest sit in the footer. */
const PROOF_ACTIONS = new Set(["SUBMIT_PROOF", "VERIFY_PROOF", "RETURN_PROOF", "REJECT_PROOF", "MARK_DOCS_RECEIVED"]);

const TONE_ICON: Record<Tone, typeof Check> = { success: CheckCircle2, warning: Clock, danger: XCircle, info: Clock, neutral: MinusCircle };
const TONE_TEXT: Record<Tone, string> = { success: "text-emerald-800", warning: "text-amber-800", danger: "text-red-800", info: "text-primary", neutral: "text-foreground" };

/** A reviewer's housekeeping, kept apart from the decision: low-emphasis, beside History. */
const SECONDARY_ACTIONS = new Set(["EDIT", "ADD_DOCUMENTS"]);
/** States the header badge already says in full, so the status band would only repeat it. */
const BADGE_SAYS_IT = new Set(["PENDING", "SENT_BACK", "REJECTED", "WITHDRAWN"]);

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

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** One line per status: what it is, where it stands, why. */
function StatusItem({ label, status, wide }: { label: string; status: StatusLine; wide?: boolean }) {
  const Icon = TONE_ICON[status.tone];
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-2 ${wide ? "lg:col-span-2" : ""}`}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span className={`inline-flex min-w-0 items-center gap-1 text-sm font-semibold ${TONE_TEXT[status.tone]}`}>
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{status.value}</span>
        </span>
        <span className="min-w-0 break-words text-sm text-muted-foreground">{status.detail}</span>
      </dd>
    </div>
  );
}

/** A file as something to look at before opening: a thumbnail for a picture, its kind, and its name. */
function Documents({ files, noun, requestId }: { files: { url: string; name: string }[]; noun: "Document" | "Proof"; requestId: string }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((f, i) => {
        const ext = f.name.includes(".") ? f.name.split(".").pop()!.toLowerCase() : "";
        const label = `View ${noun}${files.length > 1 ? ` ${i + 1}` : ""}${ext ? ` (${ext.toUpperCase()})` : ""}`;
        return (
          <li key={f.url} className="min-w-0 max-w-full">
            <a href={proofHref(f.url, requestId)} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${f.name}, opens in a new tab`} title={f.name}
              className={`flex min-h-10 min-w-0 items-center gap-2 rounded-md border py-1 pl-1 pr-2 hover:bg-accent ${LINK}`}>
              {["jpg", "jpeg", "png", "webp"].includes(ext) ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small preview of an uploaded file
                <img src={proofHref(f.url, requestId)} alt="" loading="lazy" className="size-8 shrink-0 rounded-md border object-cover" />
              ) : (
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted"><FileText className="size-4 text-muted-foreground" aria-hidden /></span>
              )}
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-sm text-primary">{label}<ExternalLink className="size-4 shrink-0" aria-hidden /></span>
                <span className="block truncate text-xs text-muted-foreground">{f.name}</span>
              </span>
            </a>
          </li>
        );
      })}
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

  const button = (a: ActionButton) => (
    <Button
      key={a.action}
      size="sm"
      variant={a.variant === "primary" ? "default" : a.action === "CANCEL" || SECONDARY_ACTIONS.has(a.action) ? "ghost" : "outline"}
      className={[
        "min-h-10 sm:min-h-9",
        // On a phone the next step takes its own row, above the others.
        a.variant === "primary" ? "order-first col-span-2 sm:order-none" : "",
        a.variant === "destructive" ? "border-red-200 text-destructive" : "",
        a.action === "CANCEL" || SECONDARY_ACTIONS.has(a.action) ? "text-muted-foreground" : "",
      ].join(" ")}
      onClick={() => onAct({ request, action: a.action, needsRemark: a.needsRemark })}
    >
      {a.icon === "upload" && <FileUp className="size-4" aria-hidden />}
      {a.label}
    </Button>
  );
  // The next step last (right) on a desktop; withdrawal first, apart from it.
  const ordered = (list: ActionButton[]) => [...list].sort((a, b) =>
    Number(a.variant === "primary") - Number(b.variant === "primary") || Number(b.action === "CANCEL") - Number(a.action === "CANCEL"));
  // Actions of the proof requirement sit beside its deadline, the rest beside History: housekeeping on the left,
  // the decision on the right.
  const footer = ordered(need ? otherActions : actions);
  const secondaryActions = footer.filter((a) => SECONDARY_ACTIONS.has(a.action));
  const decisionActions = footer.filter((a) => !SECONDARY_ACTIONS.has(a.action));
  const dayCount = Math.round((Date.parse(p.toDate) - Date.parse(p.fromDate)) / 86_400_000) + 1;
  const classDays = p.coverageDates.length;
  // One four-column grid: the description takes what the fields before it leave of the row.
  const beforeDescription = [p.venue, p.eventLocation, p.guideName].filter(Boolean).length;
  const descriptionSpan = ["lg:col-span-4", "lg:col-span-3", "lg:col-span-2", "lg:col-span-4"][beforeDescription];

  return (
    <Card className="overflow-hidden" aria-labelledby={titleId} role="article">
      {/* Who is applying comes first, then what for. */}
      <section className="space-y-1 px-4 py-2" aria-label="Permission request details">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium text-foreground">Permission Request Details</h4>
          <StatusBadge request={overall} />
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 lg:grid-cols-4">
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

      <section className="space-y-2 border-t px-4 py-2" aria-labelledby={titleId}>
        <div className="min-w-0 space-y-1">
          <h3 id={titleId} className="break-words text-lg font-semibold tracking-tight text-foreground">{p.otherCategory || p.categoryLabel}: {p.title}</h3>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
            <span>{p.fromDate === p.toDate ? dmy(p.fromDate) : `${dmy(p.fromDate)} to ${dmy(p.toDate)}`} · {formatPeriods(p.periods, p.periodsByDate)}</span>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium tabular-nums">{dayCount} day{dayCount === 1 ? "" : "s"}{classDays !== dayCount && `, ${classDays} class day${classDays === 1 ? "" : "s"}`}</span>
            {p.late && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800">
                <Info className="size-4 shrink-0" aria-hidden />
                {(p.noticeHours ?? 0) < 0 ? "Permission request submitted late" : "Submitted with less notice than preferred."}
              </span>
            )}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 lg:grid-cols-4">
          {p.venue && <Field label={isInternship ? "Organization / Location" : "Place"}>{p.venue}</Field>}
          {p.eventLocation && <Field label="Event Location">{EVENT_LOCATION_LABELS[p.eventLocation]}</Field>}
          {p.guideName && <Field label="Faculty Guide">{p.guideName}</Field>}
          <Field label="Description" className={`col-span-2 ${descriptionSpan}`}><span className="whitespace-pre-wrap">{p.description}</span></Field>
        </dl>
      </section>

      {(s.verification || !BADGE_SAYS_IT.has(s.state)) && (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 border-t bg-muted px-4 py-2 lg:grid-cols-2" aria-label="Application status">
          <StatusItem label="Permission" status={s.permission} wide={!s.verification} />
          {s.verification && <StatusItem label="Verification" status={s.verification} />}
        </dl>
      )}

      {pending && p.correction?.status === "OPEN" && (
        <div className={`border-t px-4 py-2 text-sm ${TONE_CLASS.warning}`} role="status">
          Sent back by {p.correction.requestedBy.name} for correction: {p.correction.remark}{/[.!?]$/.test(p.correction.remark?.trim() ?? "") ? "" : "."}
        </div>
      )}

      {isEffectStuck(request) && (
        <div className={`flex flex-wrap items-center gap-2 border-t px-4 py-2 text-sm ${TONE_CLASS.danger}`} role="alert">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{request.status === "APPROVED" ? "Approved, but the attendance update did not complete. Some periods already marked may not show the change." : "The attendance update did not complete. Some periods may still show as Permission."}</span>
          {view !== "mine" && !viewOnly && (
            <Button size="sm" variant="outline" onClick={() => onAct({ request, action: "RETRY", needsRemark: false })}>
              <RefreshCw className="size-4" aria-hidden />
              Retry
            </Button>
          )}
        </div>
      )}

      {need && (
        <section className="flex flex-col gap-2 border-t px-4 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between" aria-label={need.title}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-base font-medium text-foreground">{need.title}</h4>
              <Badge variant="outline" className={`rounded-md text-xs ${TONE_CLASS[need.tone]}`}>{need.status}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{need.detail}</p>
          </div>
          <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:gap-4">
            <p className="text-sm">
              <span className="mr-2 text-xs text-muted-foreground">Submission Deadline</span>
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
            {proofActions.length > 0 && <div className="grid grid-cols-2 gap-2 [&>*:only-child]:col-span-2 sm:flex sm:flex-wrap sm:justify-end">{ordered(proofActions).map(button)}</div>}
          </div>
        </section>
      )}

      <section className="space-y-2 border-t px-4 py-2" aria-label="Approval">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Approving Authority">{stageLabel(approval?.stage ?? stage ?? request.chain.at(-1) ?? "")}, {request.scope}</Field>
          {approval && <Field label="Approved By">{approval.actorName} on {formatDateTime(new Date(approval.at))}</Field>}
          {p.proof.length > 0 && <Field label="Uploaded Documents"><Documents files={p.proof} noun="Document" requestId={request.id} /></Field>}
          {!!p.afterProof?.files?.length && <Field label="Submitted Proof"><Documents files={p.afterProof.files} noun="Proof" requestId={request.id} /></Field>}
        </dl>
        {request.chain.length > 1 && <Route request={request} />}
        {pending && request.escalateAt && (
          <p className="text-xs text-muted-foreground">
            If nobody decides by <span className="font-medium text-foreground">{formatDateTime(new Date(request.escalateAt))}</span>, it moves up to {stageLabel(request.chain[request.stageIndex + 1])}.
          </p>
        )}
      </section>

      <footer className="border-t">
        <div className="flex flex-col gap-2 px-4 py-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button type="button" className={`-ml-2 flex min-h-10 min-w-0 items-center gap-2 px-2 text-left text-sm hover:bg-accent sm:min-h-9 ${LINK}`}
              onClick={() => setHistoryOpen((o) => !o)} aria-expanded={historyOpen} aria-controls={historyId}>
              <ChevronDown className={`size-4 shrink-0 transition-transform ${historyOpen ? "rotate-180" : ""}`} aria-hidden />
              <span className="font-medium text-foreground">History</span>
              <span className="min-w-0 text-xs text-muted-foreground">
                {request.history.length} update{request.history.length === 1 ? "" : "s"}
                {lastUpdate && `, last on ${formatDateTime(new Date(lastUpdate.at))}`}
              </span>
            </button>
            {secondaryActions.map(button)}
          </div>
          {decisionActions.length > 0 && <div className="grid grid-cols-2 gap-2 [&>*:only-child]:col-span-2 sm:ml-auto sm:flex sm:flex-wrap sm:justify-end">{decisionActions.map(button)}</div>}
        </div>
        <ol id={historyId} hidden={!historyOpen} className="space-y-2 px-4 pb-3 text-sm" aria-label="Request history">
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
      </footer>
    </Card>
  );
}
