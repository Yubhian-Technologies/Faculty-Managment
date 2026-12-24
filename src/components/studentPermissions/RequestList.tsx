"use client";

import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ExternalLink,
  FileUp,
  Inbox,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { dmy } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/store/authStore";
import {
  type ListView,
  type PermissionRequestView,
} from "./api";
import {
  EmptyState,
  ListSkeleton,
  LoadError,
  formatPeriods,
  formatRange,
  stageLabel,
  StatusBadge,
} from "./statusBadge";
import { EVENT_LOCATION_LABELS } from "./eventFields";
import { changedValues, EditFields, needsPastChoice, RevokeChoice } from "./manageFields";
import { actionsFor } from "@/lib/studentPermissions/lifecycle";
import { useRequestActionDialog, type PendingAction } from "./useRequestActionDialog";
import { useRequestList } from "./useRequestList";

// A list of requests with the actions that make sense in that context:
//   mine       - withdraw while pending
//   inbox      - approve / reject what is waiting for me
//   oversight  - everything in my departments; revoke an approval, retry a failed attendance update

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });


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

function Route({ request }: { request: PermissionRequestView }) {
  const skipped = new Set(
    request.history.filter((h) => h.action === "SKIP").map((h) => h.stage),
  );
  return (
    <ol
      className="flex flex-wrap items-center gap-1.5 text-xs"
      aria-label="Approval route"
    >
      {request.chain.map((stage, i) => {
        const done =
          request.status === "APPROVED" ||
          request.status === "REVOKED" ||
          i < request.stageIndex;
        const current =
          request.status === "PENDING" && i === request.stageIndex;
        const rejected =
          request.status === "REJECTED" && i === request.stageIndex;
        return (
          <li key={stage} className="flex items-center gap-1.5">
            {i > 0 && (
              <span className="text-muted-foreground" aria-hidden>
                →
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                rejected
                  ? "border-red-300 bg-red-50 text-red-800"
                  : current
                    ? "border-primary bg-primary/10 text-primary font-medium"
                    : done
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "border-transparent text-muted-foreground"
              }`}
            >
              {done && !skipped.has(stage) && (
                <Check className="h-3 w-3" aria-hidden />
              )}
              {stageLabel(stage)}
              {skipped.has(stage) ? " (skipped)" : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function RequestCard({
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
  const [open, setOpen] = useState(false);
  const mine = request.requesterUid === viewerUid;
  // The College Office reads the whole college's requests, never acts on them.
  const viewOnly = useCollegeViewOnly();
  const displayCategory = p.otherCategory || p.categoryLabel;
  const actions = actionsFor(request, { view, mine, overseer, viewOnly });

  // A coloured left edge tells the state at a glance when scanning a long list on a phone.
  const edge =
    request.status === "APPROVED"
      ? "border-l-emerald-500"
      : request.status === "REJECTED"
        ? "border-l-red-500"
        : request.status === "PENDING"
          ? "border-l-amber-400"
          : "border-l-muted-foreground/30";

  return (
    <Card className={`overflow-hidden border border-l-4 shadow-xs ${edge}`}>
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold break-words text-sm sm:text-base">
              {p.title}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              <span className="font-medium text-foreground/80">
                {displayCategory}
              </span>
              <span className="mx-1.5" aria-hidden>
                ·
              </span>
              {formatRange(p.fromDate, p.toDate)}
              <span className="mx-1.5" aria-hidden>
                ·
              </span>
              {formatPeriods(p.periods, p.periodsByDate)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
            {p.eventLocation && (
              <Badge variant="outline" className="text-xs rounded-md">{EVENT_LOCATION_LABELS[p.eventLocation]}</Badge>
            )}
            {p.late && (
              <Badge
                variant="outline"
                className="border-amber-300 text-amber-800 text-xs rounded-md"
                title="Raised with less than the preferred notice."
              >
                <AlertTriangle className="h-3 w-3 mr-1" aria-hidden />
                Short notice
              </Badge>
            )}
            <StatusBadge request={request} />
          </div>
        </div>

        <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
          {p.description}
        </p>

        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2 sm:text-sm">
          <div className="flex min-w-0 gap-1.5">
            <dt className="shrink-0 text-muted-foreground">
              {request.requesterType === "FACULTY" ? "Raised by" : "Student"}
            </dt>
            <dd className="min-w-0 break-words font-medium text-foreground">
              {request.requesterName}
              {request.requesterType === "FACULTY" && (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  for {p.students.length} student
                  {p.students.length === 1 ? "" : "s"}
                </span>
              )}
            </dd>
          </div>
          <div className="flex min-w-0 gap-1.5">
            <dt className="shrink-0 text-muted-foreground">Department</dt>
            <dd className="min-w-0 break-words">{request.scope}</dd>
          </div>
          {p.students.length === 1 && (
            <div className="flex min-w-0 gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Class</dt>
              <dd className="font-medium text-foreground">
                Year {p.students[0].year}, Section {p.students[0].section}
              </dd>
            </div>
          )}
          {p.guideName && (
            <div className="flex min-w-0 gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Faculty Guide</dt>
              <dd className="min-w-0 break-words">{p.guideName}</dd>
            </div>
          )}
          {p.venue && (
            <div className="flex min-w-0 gap-1.5">
              <dt className="shrink-0 text-muted-foreground">Place</dt>
              <dd className="min-w-0 break-words">{p.venue}</dd>
            </div>
          )}
        </dl>

        {p.students.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {p.students.slice(0, open ? undefined : 6).map((s) => (
              <Badge
                key={s.id}
                variant="secondary"
                className="h-auto max-w-full whitespace-normal break-words py-0.5 text-left text-xs font-normal rounded-md"
              >
                {s.rollNumber} · {s.name}{" "}
                <span className="text-muted-foreground ml-1">
                  (Yr {s.year} - Sec {s.section})
                </span>
              </Badge>
            ))}
            {!open && p.students.length > 6 && (
              <button
                type="button"
                className="inline-flex min-h-10 items-center rounded px-1.5 text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen(true)}
                aria-expanded={open}
              >
                +{p.students.length - 6} more
              </button>
            )}
          </div>
        )}

        {request.status === "PENDING" && p.correction?.status === "OPEN" && (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900" role="status">
            Sent back by {p.correction.requestedBy.name} for correction: {p.correction.remark}
          </p>
        )}

        <Route request={request} />

        {request.status === "PENDING" && request.escalateAt && (
          <p className="text-xs text-muted-foreground">
            Waiting for {stageLabel(request.chain[request.stageIndex])}. If nobody decides by{" "}
            <span className="font-medium text-foreground">{when(request.escalateAt)}</span> it moves up to{" "}
            {stageLabel(request.chain[request.stageIndex + 1])}.
          </p>
        )}

        {p.proof.length > 0 && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs sm:text-sm">
            {p.proof.map((f, i) => (
              <a
                key={f.url}
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 max-w-full items-center gap-1 rounded text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{f.name}</span>
              </a>
            ))}
          </div>
        )}

        {request.status === "APPROVED" && p.proofLater && (
          <div className="space-y-2 rounded-md border bg-muted/30 p-2.5 text-xs">
            {p.afterProof?.status === "VERIFIED" ? (
              <p className="text-emerald-800 font-medium">
                {p.afterProof.markedReceived
                  ? `Documents marked received by ${p.afterProof.decidedBy?.name ?? "approver"}`
                  : `Proof verified by ${p.afterProof.decidedBy?.name ?? "approver"}`}{" "}
                · Attendance marked Present
                {p.afterProof.remark ? ` — "${p.afterProof.remark}"` : ""}
              </p>
            ) : p.afterProof?.status === "REJECTED" ? (
              <p className="text-red-800 font-medium">
                Proof rejected{p.afterProof.decidedBy?.name ? ` by ${p.afterProof.decidedBy.name}` : ""}
                {p.afterProof.remark ? `: "${p.afterProof.remark}"` : ""} · Attendance marked Absent
              </p>
            ) : p.afterProof?.status === "RETURNED" ? (
              <p className="text-amber-900">
                Proof returned{p.afterProof.decidedBy?.name ? ` by ${p.afterProof.decidedBy.name}` : ""}
                {p.afterProof.remark ? `: "${p.afterProof.remark}"` : ""}. Attendance remains On Duty while you re-upload.
              </p>
            ) : p.afterProof?.status === "SUBMITTED" ? (
              <p className="text-primary font-medium">
                Post-event proof submitted — awaiting HOD review. Attendance is On Duty until verified or rejected.
              </p>
            ) : (
              <p className="text-amber-800">
                Awaiting post-event proof upload. Attendance is On Duty (Permission) until proof is verified.
              </p>
            )}
            {p.afterProof?.dueDate && p.afterProof.status !== "VERIFIED" && p.afterProof.status !== "REJECTED" && (
              <p className={p.afterProof.dueDate < istDateKey() && p.afterProof.status !== "SUBMITTED" ? "font-medium text-red-800" : "text-muted-foreground"}>
                {p.afterProof.status === "SUBMITTED"
                  ? `Proof was due ${dmy(p.afterProof.dueDate)}.`
                  : p.afterProof.dueDate < istDateKey()
                    ? `Proof overdue - it was due ${dmy(p.afterProof.dueDate)}.`
                    : `Proof due ${dmy(p.afterProof.dueDate)}.`}
              </p>
            )}
            {!!p.afterProof?.files?.length && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-muted-foreground">Submitted proof:</span>
                {p.afterProof.files.map((f, i) => (
                  <a
                    key={f.url}
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded text-primary hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="truncate max-w-56">{f.name}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {request.effectStatus === "FAILED" && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800"
            role="alert"
          >
            <span className="flex-1">
              Approved, but the attendance update did not complete. Covered
              periods still show as Permission.
            </span>
            {view !== "mine" && !viewOnly && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() =>
                  onAct({ request, action: "RETRY", needsRemark: false })
                }
              >
                <RefreshCw className="h-3.5 w-3.5 mr-1" aria-hidden />
                Retry
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 border-t pt-2 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            className="inline-flex min-h-10 items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden
            />
            History{" "}
            {request.history.length > 0 && `(${request.history.length})`}
          </button>
          {/* On a phone the actions fill the row (Approve beside Reject), so each is an easy thumb target. */}
          {actions.length > 0 && <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end [&>button]:min-h-10 sm:[&>button]:min-h-8">
            {actions.map((a, i) => (
              <Button
                key={`${a.action}-${i}`}
                size="sm"
                variant={a.variant === "primary" ? "default" : "outline"}
                className={[a.variant === "destructive" ? "text-destructive" : "", a.wide ? "col-span-2" : ""].filter(Boolean).join(" ") || undefined}
                onClick={() => onAct({ request, action: a.action, needsRemark: a.needsRemark })}
              >
                {a.icon === "upload" && <FileUp className="h-3.5 w-3.5 mr-1" aria-hidden />}
                {a.label}
              </Button>
            ))}
          </div>}
        </div>

        {open && (
          <ol
            className="space-y-1.5 border-t pt-2 text-xs text-muted-foreground"
            aria-label="Request history"
          >
            {request.history.length === 0 && <li>No history recorded yet.</li>}
            {request.history.map((h, i) => (
              <li key={i}>
                <span className="text-foreground font-medium">
                  {h.actorName}
                </span>{" "}
                {HISTORY_VERB[h.action] ?? h.action}
                {h.stage ? ` as ${stageLabel(h.stage)}` : ""} · {when(h.at)}
                {h.remark ? ` — "${h.remark}"` : ""}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

// Radix Select items cannot have an empty value, so "all" travels as this marker.
const ALL_VALUE = "__ALL__";

function StatusFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const OPTIONS: { value: string; label: string }[] = [
    { value: "", label: "All statuses" },
    { value: "PENDING", label: "Pending" },
    { value: "APPROVED", label: "Approved" },
    { value: "REJECTED", label: "Rejected" },
    { value: "CANCELLED", label: "Withdrawn" },
    { value: "REVOKED", label: "Revoked" },
  ];
  return (
    <Select value={value || ALL_VALUE} onValueChange={(v) => onChange(v === ALL_VALUE ? "" : v)}>
      <SelectTrigger aria-label="Filter by status" className="h-11 w-full sm:h-9 sm:w-auto sm:min-w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((o) => (
          <SelectItem key={o.value || ALL_VALUE} value={o.value || ALL_VALUE}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RequestList({
  view,
  empty,
  emptyHint,
}: {
  view: ListView;
  empty: string;
  emptyHint?: string;
}) {
  const viewerUid = useAuthStore((s) => s.user?.uid) ?? "";
  // Principal / Vice Principal decide any department's request (server: canDecideStage).
  const overseer = useAuthStore((s) =>
    (s.user?.roles ?? [s.user?.role]).some(
      (r) => r === "PRINCIPAL" || r === "VICE_PRINCIPAL",
    ),
  );
  const {
    requests: data, shown, departments: depts, dept, setDept, status, setStatus,
    isLoading, isError, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage,
  } = useRequestList(view);
  const {
    pending, copy, remark, setRemark, proofLaterOverride, setProofLaterOverride, pastAttendance, setPastAttendance,
    edit, setEdit, proofFiles, removeProofFile, uploadingProof, busy, proofFileRef, open, close, onProofFile, confirm,
  } = useRequestActionDialog();

  if (isLoading) return <ListSkeleton rows={4} />;
  if (isError)
    return (
      <LoadError
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => void refetch()}
      />
    );
  if (!data?.length)
    return <EmptyState icon={Inbox} headline={empty} hint={emptyHint} />;

  return (
    <>
      <div className="mb-3 grid grid-cols-1 items-center gap-2 sm:flex sm:flex-wrap">
        {depts.length > 1 && (
          <Select value={dept || ALL_VALUE} onValueChange={(v) => setDept(v === ALL_VALUE ? "" : v)}>
            <SelectTrigger aria-label="Filter by department" className="h-11 w-full sm:h-9 sm:w-auto sm:min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_VALUE}>All departments</SelectItem>
              {depts.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <StatusFilter value={status} onChange={setStatus} />
        <span className="text-xs text-muted-foreground sm:ml-auto" role="status">
          {shown.length} of {data.length}{hasNextPage ? "+" : ""} request{data.length === 1 ? "" : "s"}
        </span>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={Inbox}
          headline="No requests match these filters."
          hint="Clear the department or status filter to see more."
        />
      ) : (
        <div className="space-y-3">
          {shown.map((r) => (
            <RequestCard
              key={r.id}
              request={r}
              view={view}
              viewerUid={viewerUid}
              overseer={overseer}
              onAct={open}
            />
          ))}
        </div>
      )}

      {hasNextPage && (
        <div className="mt-4 flex flex-col items-center gap-2">
          {(dept || status) && (
            <p className="text-xs text-muted-foreground">The filters apply to the requests loaded so far.</p>
          )}
          <Button variant="outline" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}>
            {isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Load More
          </Button>
        </div>
      )}

      <Dialog
        open={!!pending}
        onOpenChange={(o) => {
          if (!o) close();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{copy?.title}</DialogTitle>
            <DialogDescription>
              {pending?.request.payload.title} ·{" "}
              {pending?.request.requesterName}
            </DialogDescription>
          </DialogHeader>
          {pending?.action === "APPROVE" && pending.request.payload.eventLocation !== "INTERNAL" && (
            <label className="flex items-start gap-2.5 rounded-md border bg-muted/30 p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0"
                checked={proofLaterOverride}
                onChange={(e) => setProofLaterOverride(e.target.checked)}
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-foreground">
                  Collect proof after return (On Duty now, Present on verify)
                </span>
                <span className="block text-muted-foreground">
                  When checked, attendance stays On Duty (Permission) until the student uploads proof and you verify it (Present) or reject it (Absent).
                </span>
              </span>
            </label>
          )}
          {pending?.action === "REVOKE" && needsPastChoice(pending.request) && (
            <RevokeChoice value={pastAttendance} onChange={setPastAttendance} />
          )}
          {edit && pending && (pending.action === "EDIT" || pending.action === "RESUBMIT") && (
            <EditFields request={pending.request} value={edit} onChange={setEdit} />
          )}
          {(pending?.action === "SUBMIT_PROOF" || pending?.action === "ADD_DOCUMENTS") && (
            <div className="space-y-2">
              <input
                ref={proofFileRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                multiple
                className="hidden"
                onChange={(e) => void onProofFile(e.target.files)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploadingProof || proofFiles.length >= 5}
                onClick={() => proofFileRef.current?.click()}
              >
                {uploadingProof ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />
                ) : (
                  <FileUp className="h-4 w-4 mr-2" aria-hidden />
                )}
                {uploadingProof ? "Uploading…" : "Choose Proof File(s)"}
              </Button>
              {proofFiles.map((f, i) => (
                <div
                  key={f.url}
                  className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 pl-3 text-xs"
                >
                  <span className="min-w-0 truncate py-1.5">{f.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => removeProofFile(i)}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
          )}
          {copy?.remarkLabel ? (
            <div className="space-y-1.5">
              <Label htmlFor="act-remark">
                {pending?.needsRemark && pending.action === "CANCEL" ? "Reason (required)" : copy.remarkLabel}
                {pending?.needsRemark && (
                  <span className="text-destructive ml-1" aria-hidden>
                    *
                  </span>
                )}
              </Label>
              <Textarea
                id="act-remark"
                rows={3}
                maxLength={500}
                value={remark}
                autoFocus
                onChange={(e) => setRemark(e.target.value)}
                placeholder={
                  pending?.needsRemark
                    ? "Required for this action"
                    : "Optional note"
                }
                aria-required={pending?.needsRemark}
              />
              {copy.warning && (
                <p className="text-xs text-muted-foreground">{copy.warning}</p>
              )}
            </div>
          ) : (
            copy?.warning && (
              <p className="text-xs text-muted-foreground">{copy.warning}</p>
            )
          )}
          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row [&>button]:min-h-11 sm:[&>button]:min-h-9">
            <Button
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              variant={
                pending?.action === "REJECT" || pending?.action === "REVOKE" || pending?.action === "REJECT_PROOF"
                  ? "destructive"
                  : "default"
              }
              loading={busy}
              disabled={busy || uploadingProof || (!!pending?.needsRemark && !remark.trim())
                || ((pending?.action === "SUBMIT_PROOF" || pending?.action === "ADD_DOCUMENTS") && proofFiles.length === 0)
                || (pending?.action === "REVOKE" && needsPastChoice(pending.request) && !pastAttendance)
                || (pending?.action === "EDIT" && !!edit && Object.keys(changedValues(pending.request, edit)).length === 0)}
              onClick={() => void confirm()}
            >
              {copy?.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
