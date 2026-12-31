"use client";

import { FileUp, Inbox, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/store/authStore";
import { type ListView } from "./api";
import { EmptyState, formatRange, ListSkeleton, LoadError } from "./statusBadge";
import { EditFields, changedValues, needsPastChoice, RevokeChoice } from "./manageFields";
import { RequestCard } from "./RequestCard";
import { useRequestActionDialog } from "./useRequestActionDialog";
import { useRequestList } from "./useRequestList";

// A list of requests with the actions that make sense in that context:
//   mine       - withdraw while pending
//   inbox      - approve / reject what is waiting for me
//   oversight  - everything in my departments; revoke an approval, retry a failed attendance update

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
              <SelectItem value={ALL_VALUE}>All Departments</SelectItem>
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
              {pending && ` · ${formatRange(pending.request.payload.fromDate, pending.request.payload.toDate)} · ${pending.request.payload.coverageDates.length} class day${pending.request.payload.coverageDates.length === 1 ? "" : "s"}`}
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
