"use client";

import { CountedSection } from "@/components/shared/CountedSection";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { halfEndsNote } from "@/lib/leave/leaveDayParts";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useEffect, useState, useCallback } from "react";
import { Avatar } from "@/components/shared/Avatar";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { PermissionApprovalQueue } from "@/components/leave/PermissionApprovalQueue";
import { AwaitingCoverCard } from "@/components/leave/AwaitingCoverCard";
import { PeriodCoverageGrid, type PeriodCoverageEntry } from "@/components/leave/PeriodCoverageGrid";
import { cn, dmy, formatDate, formatTime12h } from "@/lib/utils";
import { CalendarClock, Check, X, ChevronDown, ChevronUp, FileCheck, BellRing, RotateCcw } from "lucide-react";
import { EFFECTIVE_CATEGORY_LABELS, EFFECTIVE_CATEGORY_ORDER, LEAVE_TYPE_LABELS, OTHER_LEAVE_CATEGORY_DESCRIPTIONS, OTHER_LEAVE_CATEGORY_LABELS, OTHER_LEAVE_CATEGORY_ORDER, LEAVE_REQUEST_STATUS_LABELS } from "@/types/leave";
import type { EffectiveLeaveCategory, LeaveRequest, OtherLeaveCategory } from "@/types/leave";

const HISTORY_PAGE = 10;
const HISTORY_FILTERS = [
  { key: "", label: "All" },
  ...(["APPROVED", "REJECTED", "CANCELLED", "REVOKED", "EXPIRED"] as const).map((key) => ({ key, label: LEAVE_REQUEST_STATUS_LABELS[key] })),
];
const ALL_STAFF = "__ALL__";

// "Replacement" mode needs ONE faculty member who is actually free for every
// affected period, not just some of them - each period's own eligibility
// list (buildPeriodCoverage) already excludes anyone busy or on leave for
// that specific day/period, so the only faculty safe to assign across the
// whole leave are the ones appearing in ALL of them.
function intersectCandidates(periods: PeriodCoverageEntry[]): { facultyId: string; facultyName: string; facultyDepartment?: string }[] {
  if (periods.length === 0) return [];
  let ids: Set<string> = new Set(periods[0].candidates.map((c) => c.facultyId));
  const nameById = new Map<string, string>();
  for (const p of periods) {
    const periodIds = new Set(p.candidates.map((c) => c.facultyId));
    for (const c of p.candidates) nameById.set(c.facultyId, c.facultyName);
    ids = new Set(Array.from(ids).filter((id) => periodIds.has(id)));
    if (ids.size === 0) break;
  }
  return Array.from(ids)
    .map((id) => ({ facultyId: id, facultyName: nameById.get(id) ?? id }))
    .sort((a, b) => a.facultyName.localeCompare(b.facultyName));
}

/** The leave type the HOD enabled, on a request made under it (attached by the approvals list). */
const grantCategoryOf = (r: LeaveRequest) => (r as LeaveRequest & { grantCategory?: OtherLeaveCategory }).grantCategory;

// Shared by /hod/leave-approvals (department queue) and /principal/leave-approvals
// (college-wide final sign-off) - the API scopes the results server-side.
//
// Standard types (CL/SL/SCL/EL/OD) only ever appear in the HOD's queue - the
// HOD's decision there is final. "Other" requests can appear in either queue:
// the HOD tags paid/unpaid and forwards (status still PENDING_HOD here), the
// Principal then sees that tag read-only and gives the real final decision
// (status PENDING_PRINCIPAL).
export function LeaveApprovalQueue({ withAwaitingCover = false, pendingExtra }: {
  withAwaitingCover?: boolean;
  /** More work waiting on this approver, listed at the end of the Pending tab. */
  pendingExtra?: React.ReactNode;
} = {}) {
  // Settings > Website Display Name > "Attendance and leave": names shown (and exported) as Display Names - display only.
  const { nameFor } = useFacultyDisplayNames();
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [remarksById, setRemarksById] = useState<Record<string, string>>({});
  const [paidById, setPaidById] = useState<Record<string, boolean>>({});
  const [categoryById, setCategoryById] = useState<Record<string, OtherLeaveCategory>>({});
  const [actingId, setActingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [category, setCategory] = useState<EffectiveLeaveCategory | typeof ALL_STAFF>(ALL_STAFF);
  // HOD-only: optional period adjustment shown while forwarding an "Other"
  // request (see PeriodSubstitution in types/leave.ts) - keyed by request id.
  const [periodsById, setPeriodsById] = useState<Record<string, PeriodCoverageEntry[]>>({});
  const [loadingPeriodsId, setLoadingPeriodsId] = useState<string | null>(null);
  const [substitutionsById, setSubstitutionsById] = useState<Record<string, Record<string, string>>>({});
  // "Adjustment" (default) = the existing per-period picker below. "Replacement"
  // = one faculty member covers every affected period for the whole leave -
  // see intersectCandidates above.
  const [coverageModeById, setCoverageModeById] = useState<Record<string, "ADJUSTMENT" | "REPLACEMENT">>({});
  const [replacementFacultyById, setReplacementFacultyById] = useState<Record<string, string>>({});

  // On Duty proof submissions awaiting this approver - see the section below
  // the main queue.
  const [odProofs, setOdProofs] = useState<LeaveRequest[]>([]);
  const [odProofReasonById, setOdProofReasonById] = useState<Record<string, string>>({});
  const [odProofActingId, setOdProofActingId] = useState<string | null>(null);

  // Approved On Duty leaves with nothing uploaded yet (never submitted, or
  // rejected and not fixed) - see the section below the proof-verification
  // one. Separate list from odProofs above: that one is "review what's been
  // uploaded", this one is "chase what hasn't".
  const [odMissingProofs, setOdMissingProofs] = useState<LeaveRequest[]>([]);
  const [odRequestingId, setOdRequestingId] = useState<string | null>(null);
  const [odRequestedIds, setOdRequestedIds] = useState<Set<string>>(new Set());

  // Post-leave certificate submissions (SL or SCL) awaiting this approver -
  // never affects pay either way (see lib/leave/leaveCertificate.ts).
  const [certificates, setCertificates] = useState<LeaveRequest[]>([]);
  const [certificateReasonById, setCertificateReasonById] = useState<Record<string, string>>({});
  const [certificateActingId, setCertificateActingId] = useState<string | null>(null);

  // Approved SCLs whose period has ended with no certificate on file yet -
  // SL is never chased here, its certificate is purely optional.
  const [missingCertificates, setMissingCertificates] = useState<LeaveRequest[]>([]);
  const [certificateRequestingId, setCertificateRequestingId] = useState<string | null>(null);
  const [certificateRequestedIds, setCertificateRequestedIds] = useState<Set<string>>(new Set());

  const [approvedRevocable, setApprovedRevocable] = useState<LeaveRequest[]>([]);
  // Which part of the queue is shown; the history is read only once its tab is opened.
  const [view, setView] = useState<"pending" | "approved" | "history">("pending");
  const [history, setHistory] = useState<LeaveRequest[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [historyStatus, setHistoryStatus] = useState("");
  const [historyShown, setHistoryShown] = useState(HISTORY_PAGE);
  const [pendingShown, setPendingShown] = useState(HISTORY_PAGE);
  const [revokeTarget, setRevokeTarget] = useState<LeaveRequest | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/leave/applications?scope=approvals");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load approvals");
      setRequests(data.requests ?? []);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load approvals" });
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Approved On Duty leaves whose proof of duty is waiting on this approver.
  // A separate fetch because these are APPROVED - `scope=approvals` only ever
  // returns PENDING_* requests, so they could never arrive through it.
  const loadOdProofs = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/applications?scope=od-proofs");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load proof submissions");
      setOdProofs(data.requests ?? []);
    } catch {
      // Deliberately quiet: the pending-approvals queue above is the primary
      // job of this screen and must still render if this secondary list fails.
      setOdProofs([]);
    }
  }, []);

  const loadOdMissingProofs = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/applications?scope=od-missing-proof");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load missing-proof list");
      setOdMissingProofs(data.requests ?? []);
    } catch {
      // Deliberately quiet - same reasoning as loadOdProofs above.
      setOdMissingProofs([]);
    }
  }, []);

  const loadCertificates = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/applications?scope=leave-certificates");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load certificate submissions");
      setCertificates(data.requests ?? []);
    } catch {
      // Deliberately quiet - same reasoning as loadOdProofs above.
      setCertificates([]);
    }
  }, []);

  const loadMissingCertificates = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/applications?scope=scl-missing-certificate");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load missing-certificate list");
      setMissingCertificates(data.requests ?? []);
    } catch {
      // Deliberately quiet - same reasoning as loadOdProofs above.
      setMissingCertificates([]);
    }
  }, []);

  const loadApprovedRevocable = useCallback(async () => {
    try {
      const res = await fetch("/api/leave/applications?scope=approved-revocable");
      const data = (await res.json()) as { requests?: LeaveRequest[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load approved leaves");
      setApprovedRevocable(data.requests ?? []);
    } catch {
      setApprovedRevocable([]);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryFailed(false);
    try {
      const res = await fetch("/api/leave/applications?scope=history");
      const data = (await res.json()) as { requests?: LeaveRequest[] };
      if (!res.ok) throw new Error();
      setHistory(data.requests ?? []);
    } catch {
      setHistoryFailed(true);
    }
  }, []);

  useEffect(() => {
    // Deferred so no state is set synchronously in the effect body (react-hooks/set-state-in-effect).
    if (view === "history") void (async () => { await loadHistory(); })();
  }, [view, loadHistory]);

  async function handleRevoke() {
    if (!revokeTarget || !revokeReason.trim()) return;
    setRevoking(true);
    try {
      const res = await fetch(`/api/leave/applications/${revokeTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REVOKE", reason: revokeReason.trim() }),
      });
      const data = (await res.json()) as { error?: string; shortenedTo?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to revoke leave");
      toast({ variant: "success", title: data.shortenedTo ? "Remaining days revoked. Days already taken stay as leave." : "Leave revoked." });
      setRevokeTarget(null);
      setRevokeReason("");
      await loadApprovedRevocable();
      setHistory(null);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to revoke leave" });
    } finally {
      setRevoking(false);
    }
  }

  async function requestCertificate(request: LeaveRequest) {
    setCertificateRequestingId(request.id);
    try {
      const res = await fetch(`/api/leave/applications/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REQUEST_CERTIFICATE" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to send the request");
      toast({ variant: "success", title: `${request.employeeName} has been notified` });
      setCertificateRequestedIds((prev) => new Set(prev).add(request.id));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to send the request" });
    } finally {
      setCertificateRequestingId(null);
    }
  }

  async function reviewCertificate(request: LeaveRequest, verify: boolean) {
    const reason = (certificateReasonById[request.id] ?? "").trim();
    if (!verify && !reason) {
      toast({ variant: "destructive", title: "Add a reason so they know what to fix" });
      return;
    }
    setCertificateActingId(request.id);
    try {
      const res = await fetch(`/api/leave/applications/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: verify ? "VERIFY_CERTIFICATE" : "REJECT_CERTIFICATE",
          ...(verify ? {} : { reason }),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to record the decision");
      toast({
        variant: "success",
        title: verify ? "Certificate verified" : "Certificate rejected",
        description: verify
          ? `${request.employeeName}'s certificate is now on file as verified.`
          : `${request.employeeName} has been asked to re-upload.`,
      });
      setCertificates((prev) => prev.filter((r) => r.id !== request.id));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to record the decision" });
    } finally {
      setCertificateActingId(null);
    }
  }

  async function requestOdProof(request: LeaveRequest) {
    setOdRequestingId(request.id);
    try {
      const res = await fetch(`/api/leave/applications/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REQUEST_OD_PROOF" }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to send the request");
      toast({ variant: "success", title: `${request.employeeName} has been notified` });
      setOdRequestedIds((prev) => new Set(prev).add(request.id));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to send the request" });
    } finally {
      setOdRequestingId(null);
    }
  }

  async function reviewOdProof(request: LeaveRequest, verify: boolean) {
    const reason = (odProofReasonById[request.id] ?? "").trim();
    if (!verify && !reason) {
      toast({ variant: "destructive", title: "Add a reason so they know what to fix" });
      return;
    }
    setOdProofActingId(request.id);
    try {
      const res = await fetch(`/api/leave/applications/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: verify ? "VERIFY_OD_PROOF" : "REJECT_OD_PROOF",
          ...(verify ? {} : { reason }),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to record the decision");
      toast({
        variant: "success",
        title: verify ? "Proof verified" : "Proof rejected",
        description: verify
          ? `${request.employeeName}'s On Duty days remain paid.`
          : `${request.employeeName} has been asked to re-upload.`,
      });
      setOdProofs((prev) => prev.filter((r) => r.id !== request.id));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to record the decision" });
    } finally {
      setOdProofActingId(null);
    }
  }

  useEffect(() => {
    load();
    // Fetched alongside the pending queue rather than from its own effect -
    // secondary lists load in parallel on mount.
    loadOdProofs();
    loadOdMissingProofs();
    loadCertificates();
    loadMissingCertificates();
    loadApprovedRevocable();
  }, [load, loadOdProofs, loadOdMissingProofs, loadCertificates, loadMissingCertificates, loadApprovedRevocable]);

  useEffect(() => {
    if (!expandedId) return;
    const r = requests.find((req) => req.id === expandedId);
    // Both standard types (CL/SL/...) and "Other" requests reach here now -
    // a standard type already has the requester's own picks from
    // submission (mode: "FULL" in applications/route.ts POST), which get
    // seeded into substitutionsById below so the HOD only has to touch
    // what actually needs changing instead of re-picking from scratch.
    const isPendingHod = !!r && r.status === "PENDING_HOD";
    if (!isPendingHod || r!.isLongLeave || periodsById[expandedId]) return;
    setLoadingPeriodsId(expandedId);
    fetch(`/api/leave/period-coverage?requestId=${expandedId}`)
      .then((res) => res.json() as Promise<{ periods?: PeriodCoverageEntry[] }>)
      .then((data) => {
        setPeriodsById((prev) => ({ ...prev, [expandedId]: data.periods ?? [] }));
        // Pending coverage is seeded alongside committed, so a substitute the
        // approver already named still shows as chosen when they come back to
        // forward the request.
        const onRecord = [...(r!.periodSubstitutions ?? []), ...(r!.pendingPeriodSubstitutions ?? [])];
        if (onRecord.length) {
          const seeded: Record<string, string> = {};
          for (const p of onRecord) seeded[`${p.date}|${p.timetableSlotId}`] = p.substituteFacultyId;
          setSubstitutionsById((prev) => ({ ...prev, [expandedId]: { ...seeded, ...(prev[expandedId] ?? {}) } }));
          // One person covering every affected period is what Replacement
          // means - reflect that back into its picker when it is the case.
          const ids = new Set(onRecord.map((p) => p.substituteFacultyId));
          if (ids.size === 1 && (r!.pendingPeriodSubstitutions?.length ?? 0) > 0) {
            const only = [...ids][0];
            setReplacementFacultyById((prev) => ({ ...prev, [expandedId]: prev[expandedId] ?? only }));
          }
        }
      })
      .catch(() => setPeriodsById((prev) => ({ ...prev, [expandedId]: [] })))
      .finally(() => setLoadingPeriodsId((prev) => (prev === expandedId ? null : prev)));
  }, [expandedId, requests, periodsById]);

  // Whether this HOD has named coverage that isn't already on the request -
  // the same comparison PROPOSE_COVERAGE makes server-side (see the `changed`
  // filter in applications/[id]/route.ts). Picks are seeded from the
  // requester's own submission above, so "the HOD touched something" can't be
  // inferred from the picks being non-empty; they have to be compared.
  function hasNewCoverage(r: LeaveRequest): boolean {
    const periods = periodsById[r.id] ?? [];
    if (periods.length === 0) return false;
    // Committed coverage AND coverage already sent and awaiting acceptance -
    // both count as "on record", so re-opening the request after sending an
    // adjustment request doesn't offer to send the same one again.
    const onRecord = new Map(
      [...(r.periodSubstitutions ?? []), ...(r.pendingPeriodSubstitutions ?? [])]
        .map((p) => [`${p.date}|${p.timetableSlotId}`, p.substituteFacultyId])
    );
    if ((coverageModeById[r.id] ?? "ADJUSTMENT") === "REPLACEMENT") {
      const replacement = replacementFacultyById[r.id];
      if (!replacement) return false;
      return periods.some((p) => onRecord.get(`${p.date}|${p.timetableSlotId}`) !== replacement);
    }
    return Object.entries(substitutionsById[r.id] ?? {}).some(([key, id]) => id && onRecord.get(key) !== id);
  }

  async function act(r: LeaveRequest, action: "APPROVE" | "REJECT") {
    const isPendingHod = r.status === "PENDING_HOD";
    const isHodOtherDecision = isPendingHod && !!r.isOtherRequest;
    // PENDING_PRINCIPAL: a Vice Principal's own Other leave, which skips the
    // HOD stage entirely and reaches here still untagged - the Principal
    // decides it themselves, in the same Approve action. PENDING_VICE_PRINCIPAL:
    // an HOD-forwarded Other request (already tagged paid/unpaid by the HOD).
    const isPrincipalOtherDecision = (r.status === "PENDING_PRINCIPAL" || r.status === "PENDING_VICE_PRINCIPAL") && !!r.isOtherRequest;
    const needsPaidLeaveDecision = !!r.isOtherRequest && r.isPaidLeave === undefined && (isHodOtherDecision || isPrincipalOtherDecision);
    if (action === "APPROVE" && needsPaidLeaveDecision && (paidById[r.id] ?? r.isPaidLeave) === undefined) {
      toast({ variant: "destructive", title: "Select whether this is paid or unpaid leave" });
      return;
    }
    if (action === "APPROVE" && isPrincipalOtherDecision && (categoryById[r.id] ?? grantCategoryOf(r)) === undefined) {
      toast({ variant: "destructive", title: "Select a leave category before approving" });
      return;
    }
    setActingId(r.id);
    try {
      const mode = coverageModeById[r.id] ?? "ADJUSTMENT";
      const periods = periodsById[r.id] ?? [];
      const picks = substitutionsById[r.id] ?? {};
      const replacementFacultyId = replacementFacultyById[r.id];
      // Sent for ANY PENDING_HOD decision now, not just "Other" - a standard
      // type's picks are pre-filled from the requester's own submission (see
      // the periods-fetch effect above), so approving without touching
      // anything still resubmits them unchanged; the server-side merge in
      // applications/[id]/route.ts only overrides the periods actually
      // included here, same as an explicit HOD adjustment.
      const periodSubstitutions =
        action !== "APPROVE" || !isPendingHod
          ? undefined
          : mode === "REPLACEMENT"
            ? replacementFacultyId && periods.length > 0
              ? periods.map((p) => ({
                  date: p.date,
                  timetableSlotId: p.timetableSlotId,
                  substituteFacultyId: replacementFacultyId,
                }))
              : undefined
            : Object.keys(picks).length > 0
              ? periods
                  .filter((p) => picks[`${p.date}|${p.timetableSlotId}`])
                  .map((p) => ({
                    date: p.date,
                    timetableSlotId: p.timetableSlotId,
                    substituteFacultyId: picks[`${p.date}|${p.timetableSlotId}`],
                  }))
              : undefined;
      // A period pick that's actually NEW/CHANGED here needs that substitute's
      // own acceptance before this can go any further - see
      // PROPOSE_COVERAGE in applications/[id]/route.ts. Sent as a separate
      // call first: if it finds nothing genuinely new (everything already
      // matches what's on record, e.g. the requester's own unchanged picks),
      // the follow-up APPROVE/forward below proceeds immediately, same as
      // before. If it does find changes, APPROVE is rejected with a clear
      // "awaiting acceptance" error instead of silently going through.
      if (periodSubstitutions?.length) {
        const proposeRes = await fetch(`/api/leave/applications/${r.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "PROPOSE_COVERAGE",
            periodSubstitutions,
            // Persisted now rather than only on APPROVE: the approver leaves
            // this form until the substitute accepts, and would otherwise have
            // to pick paid/unpaid again on return.
            ...(typeof paidById[r.id] === "boolean" ? { isPaidLeave: paidById[r.id] } : {}),
          }),
        });
        const proposeData = (await proposeRes.json()) as { error?: string; changed?: boolean };
        if (!proposeRes.ok) throw new Error(proposeData.error ?? "Unable to update coverage");
        // Naming someone new is its own step: they have to accept before this
        // can go to the Principal. Stop here rather than attempting the
        // forward, which the server would reject anyway ("still awaiting
        // acceptance") - that read as a failure when it was the flow working.
        if (proposeData.changed) {
          toast({
            variant: "success",
            title: "Adjustment request sent",
            description: "Forward to the Principal once they accept, and track it under Leave Approvals.",
          });
          setActingId(null);
          void load();
          return;
        }
      }

      const res = await fetch(`/api/leave/applications/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          remarks: remarksById[r.id],
          isPaidLeave: r.isOtherRequest ? (paidById[r.id] ?? r.isPaidLeave) : undefined,
          otherLeaveCategory: isPrincipalOtherDecision ? (categoryById[r.id] ?? grantCategoryOf(r)) : undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      toast({
        variant: "success",
        title: action === "REJECT" ? "Request rejected" : isHodOtherDecision ? "Forwarded to Principal" : "Request approved",
      });
      setRequests((prev) => prev.filter((req) => req.id !== r.id));
      setExpandedId((prev) => (prev === r.id ? null : prev));
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Action failed" });
      // A PROPOSE_COVERAGE that found real changes leaves this request with a
      // new pending acceptance even though the APPROVE call right after it
      // failed - reload so the queue reflects that instead of showing stale
      // picks that look like nothing happened.
      void load();
    } finally {
      setActingId(null);
    }
  }

  const inTab = (r: LeaveRequest) => category === ALL_STAFF || r.category === category;
  const visibleRequests = requests.filter(inTab);
  // The after-approval lists below follow the tab too (a Vacation Staff on-duty proof is not shown under Supporting Staff).
  const odProofsShown = odProofs.filter(inTab);
  const odMissingShown = odMissingProofs.filter(inTab);
  const certificatesShown = certificates.filter(inTab);
  const missingCertificatesShown = missingCertificates.filter(inTab);
  const approvedRevocableShown = approvedRevocable.filter(inTab);
  const historyInTab = (history ?? []).filter(inTab);
  const historyRows = historyStatus ? historyInTab.filter((r) => r.status === historyStatus) : historyInTab;
  const pendingCount = visibleRequests.length + odProofsShown.length + certificatesShown.length;
  const approvedCount = approvedRevocableShown.length + odMissingShown.length + missingCertificatesShown.length;
  // Each staff group with what is waiting in it, so a request in another group is never missed.
  const waiting = [...requests, ...odProofs, ...certificates];
  const staffGroups: { key: EffectiveLeaveCategory | typeof ALL_STAFF; label: string; count: number }[] = [
    { key: ALL_STAFF, label: "All Staff", count: waiting.length },
    ...EFFECTIVE_CATEGORY_ORDER.map((key) => ({ key, label: EFFECTIVE_CATEGORY_LABELS[key], count: waiting.filter((r) => r.category === key).length })),
  ];

  const groupLabel = category === ALL_STAFF ? "" : EFFECTIVE_CATEGORY_LABELS[category];
  const views = [
    { key: "pending", label: "Pending", count: pendingCount },
    { key: "approved", label: "Approved & Upcoming", count: approvedCount },
    { key: "history", label: "History", count: null },
  ] as const;

  return (
    <section className="space-y-4" aria-label="Leave requests">
      <div className="border-b">
        <div role="tablist" aria-label="Request status" className="no-scrollbar -mb-px flex gap-6 overflow-x-auto">
          {views.map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={view === v.key}
              onClick={() => setView(v.key)}
              className={cn(
                "flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 pb-2 text-sm font-medium transition-colors",
                view === v.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {v.label}
              {v.count !== null && (
                <span className={cn("rounded-full px-2 text-xs tabular-nums", v.count > 0 && v.key === "pending" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                  {v.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div role="group" aria-label="Staff group" className="flex flex-wrap items-center gap-2">
        {staffGroups.map((g) => {
          const selected = category === g.key;
          return (
            <button
              key={g.key}
              type="button"
              aria-pressed={selected}
              onClick={() => { setCategory(g.key); setPendingShown(HISTORY_PAGE); }}
              className={cn(
                "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors",
                selected ? "border-primary bg-primary/10 text-primary" : "border-input bg-background text-foreground hover:bg-accent",
              )}
            >
              {selected && <Check className="size-4" aria-hidden />}
              {g.label}
              {view === "pending" && <span className="text-xs tabular-nums text-muted-foreground">{g.count}</span>}
            </button>
          );
        })}
      </div>

      {/* Hidden rather than unmounted, so the lists inside keep their data between tabs. */}
      <div className={cn("space-y-4", view !== "pending" && "hidden")}>
      {/* Every other kind of waiting work sits ABOVE the leave list, one row each: the list
          has no length limit, and whatever follows it is never reached. */}
      {/* Proof of duty for leaves that are ALREADY approved - a separate list,
          not another tab, because the tab strip above is spent on the
          new-joining/vacation/non-vacation split and these rows aren't part of
          that dimension. Renders nothing at all when there's none outstanding. */}
      {odProofsShown.length > 0 && (
        <CountedSection title="On Duty Proof Verification" count={odProofsShown.length} description="On-duty leave is considered paid leave only after the duty is verified. Review the supporting document or reject it with a reason so it can be uploaded again.">
          {odProofsShown.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={r.employeeName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-tight">{r.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(r.fromDate)} – {formatDate(r.toDate)} · {r.totalDays} day
                        {r.totalDays === 1 ? "" : "s"}
                        {r.department ? ` · ${r.department}` : ""}
                      </p>
                    </div>
                  </div>
                  <Badge variant="pending" className="shrink-0">On Duty</Badge>
                </div>

                {r.reason && <p className="text-xs text-muted-foreground">{r.reason}</p>}

                {r.applyProofUrl && (
                  <a
                    href={r.applyProofUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <FileCheck className="h-3.5 w-3.5" /> View document attached at apply time
                  </a>
                )}

                {r.odProofUrl && (
                  <a
                    href={r.odProofUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <FileCheck className="h-3.5 w-3.5" /> View proof of duty
                  </a>
                )}

                <div>
                  <label className="text-xs font-medium">Reason (required to reject)</label>
                  <Textarea
                    className="mt-1 text-xs"
                    rows={2}
                    placeholder="the certificate doesn't cover these dates"
                    value={odProofReasonById[r.id] ?? ""}
                    onChange={(e) => setOdProofReasonById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={odProofActingId === r.id}
                    onClick={() => void reviewOdProof(r, false)}
                  >
                    <X className="h-4 w-4 mr-1" /> Reject
                  </Button>
                  <Button size="sm" disabled={odProofActingId === r.id} onClick={() => void reviewOdProof(r, true)}>
                    <Check className="h-4 w-4 mr-1" /> Verify
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </CountedSection>
      )}

      {/* Post-leave certificates (SL or SCL) awaiting review - never affects
          whether the leave is paid, for either type. */}
      {certificatesShown.length > 0 && (
        <CountedSection title="Certificate Verification" count={certificatesShown.length} description="These do not affect whether the leave is paid. Verify the document, or reject it with a reason so it can be uploaded again.">
          {certificatesShown.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={r.employeeName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-tight">{r.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(r.fromDate)} – {formatDate(r.toDate)} · {r.totalDays} day
                        {r.totalDays === 1 ? "" : "s"}
                        {r.department ? ` · ${r.department}` : ""}
                      </p>
                    </div>
                  </div>
                  <Badge variant="pending" className="shrink-0">
                    {r.leaveTypeCode ? LEAVE_TYPE_LABELS[r.leaveTypeCode] : "Leave"}
                  </Badge>
                </div>

                {r.reason && <p className="text-xs text-muted-foreground">{r.reason}</p>}

                {r.applyProofUrl && (
                  <a
                    href={r.applyProofUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <FileCheck className="h-3.5 w-3.5" /> View document attached at apply time
                  </a>
                )}

                {r.certificateUrl && (
                  <a
                    href={r.certificateUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  >
                    <FileCheck className="h-3.5 w-3.5" /> View certificate
                  </a>
                )}

                <div>
                  <label className="text-xs font-medium">Reason (required to reject)</label>
                  <Textarea
                    className="mt-1 text-xs"
                    rows={2}
                    placeholder="the certificate doesn't cover these dates"
                    value={certificateReasonById[r.id] ?? ""}
                    onChange={(e) => setCertificateReasonById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={certificateActingId === r.id}
                    onClick={() => void reviewCertificate(r, false)}
                  >
                    <X className="h-4 w-4 mr-1" /> Reject
                  </Button>
                  <Button size="sm" disabled={certificateActingId === r.id} onClick={() => void reviewCertificate(r, true)}>
                    <Check className="h-4 w-4 mr-1" /> Verify
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </CountedSection>
      )}

      <PermissionApprovalQueue category={category === ALL_STAFF ? undefined : category} />
      {withAwaitingCover && <AwaitingCoverCard category={category === ALL_STAFF ? undefined : category} />}
      {pendingExtra}
      {visibleRequests.length > 0 && (
        <h2 className="pt-2 text-sm font-semibold">Leave Requests ({visibleRequests.length})</h2>
      )}
      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-shimmer rounded-xl bg-muted" />
          ))}
        </div>
      ) : visibleRequests.length === 0 ? (
        pendingCount === 0 && (
          <QueueEmpty
            title={groupLabel ? `No pending requests from ${groupLabel}` : "No requests are waiting for your decision"}
            hint={groupLabel && requests.length > 0 ? `${requests.length} waiting in other staff groups.` : "New requests appear here."}
            action={groupLabel && requests.length > 0 ? <Button variant="outline" onClick={() => setCategory(ALL_STAFF)}>Show All Staff</Button> : undefined}
          />
        )
      ) : (
        <div className="space-y-2.5">
          {visibleRequests.slice(0, pendingShown).map((r) => {
            const isOtherRequest = !!r.isOtherRequest;
            const isPendingHod = r.status === "PENDING_HOD";
            const isHodOtherDecision = isPendingHod && isOtherRequest;
            const isPrincipalOtherDecision = (r.status === "PENDING_PRINCIPAL" || r.status === "PENDING_VICE_PRINCIPAL") && isOtherRequest;
            const isExpanded = expandedId === r.id;
            return (
              <Card key={r.id} className={cn("transition-colors hover:border-foreground/20", isExpanded && "border-primary hover:border-primary")}>
                <CardHeader
                  className="p-4 cursor-pointer select-none rounded-xl"
                  onClick={() => setExpandedId(isExpanded ? null : r.id)}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    setExpandedId(isExpanded ? null : r.id);
                  }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <Avatar name={r.employeeName} size="sm" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold leading-tight">{r.employeeName}</p>
                        {r.department && (
                          <Badge variant="outline" className="capitalize font-normal">
                            {r.department}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {formatDate(r.fromDate)} - {formatDate(r.toDate)} &middot; {r.totalDays} day{r.totalDays === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                      {r.unitRoute && <Badge variant="outline">With Unit Head · {r.unitRoute.approverUnitName}</Badge>}
                      {r.postLocked && <Badge variant="outline">With {r.approverPost?.title}</Badge>}
                      <Badge variant="secondary">
                        {isOtherRequest ? (grantCategoryOf(r) ? OTHER_LEAVE_CATEGORY_LABELS[grantCategoryOf(r)!] : "Other") : LEAVE_TYPE_LABELS[r.leaveTypeCode!]}
                      </Badge>
                      {r.isHalfDay && (
                        <Badge variant="outline">Half Day &middot; {r.halfDaySession === "AN" ? "Afternoon" : "Forenoon"}</Badge>
                      )}
                      {halfEndsNote(r, dmy) && <Badge variant="outline">{halfEndsNote(r, dmy)}</Badge>}
                      {r.extendsRequestId && (
                        <Badge variant="outline" title="This extends a leave that is already approved.">
                          Extension
                        </Badge>
                      )}
                      {isOtherRequest && !isHodOtherDecision && r.isPaidLeave !== undefined && (
                        <Badge variant={r.isPaidLeave ? "approved" : "modified"}>
                          {r.isPaidLeave ? "Paid" : "Unpaid"}
                        </Badge>
                      )}
                      {isExpanded ? <ChevronUp className="ml-auto h-4 w-4 text-muted-foreground" /> : <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground" />}
                    </div>
                  </div>
                </CardHeader>

                {isExpanded && (
                  <CardContent className="px-4 pb-4 pt-0 space-y-3 border-t">
                    <div className="space-y-1.5 pt-3">
                      <label className="text-xs text-muted-foreground">Reason</label>
                      <p className="text-sm">{r.reason || <span className="text-muted-foreground italic">No reason provided</span>}</p>
                      {r.proofRoutedTo === "EXAM_CELL" && (
                        <Badge variant="secondary" >Proof goes to Exam Cell</Badge>
                      )}
                    </div>

                    {(r.placeOfVisit || r.pointOfContact) && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="text-xs text-muted-foreground">{r.leaveTypeCode === "OD" ? "Place of Visit" : "Leave Address"}</label>
                          <p className="text-sm">{r.placeOfVisit || "—"}</p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-muted-foreground">Contact Person</label>
                          <p className="text-sm">{r.pointOfContact || "—"}</p>
                        </div>
                      </div>
                    )}

                    {/* SCL's mandatory apply-time evidence - attached at
                        submission, distinct from the post-leave certificate
                        flow (see the "Certificate Verification" section
                        below, which only covers APPROVED requests). */}
                    {r.applyProofUrl && (
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">Supporting Evidence</label>
                        <p className="text-sm">
                          <a
                            href={r.applyProofUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline"
                          >
                            View attached proof
                          </a>
                        </p>
                      </div>
                    )}

                    {isOtherRequest && (isHodOtherDecision || isPrincipalOtherDecision) && (
                      <div className="max-w-xs space-y-1.5">
                        <label className="text-xs text-muted-foreground">Paid or unpaid?</label>
                        <Select
                          value={(paidById[r.id] ?? r.isPaidLeave) === undefined ? "" : String(paidById[r.id] ?? r.isPaidLeave)}
                          onValueChange={(v) => setPaidById((prev) => ({ ...prev, [r.id]: v === "true" }))}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select paid or unpaid" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="true">Paid</SelectItem>
                            <SelectItem value="false">Unpaid</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {isPendingHod && r.isLongLeave && (
                      <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                        Longer than 15 days: the HOD chooses who takes their subjects under Long Leave Replacements.
                      </p>
                    )}
                    {isPendingHod && !r.isLongLeave && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <label className="text-xs text-muted-foreground">
                            {isOtherRequest && !r.periodSubstitutions?.length ? "Adjust / replace periods (optional)" : `Coverage - arranged by ${r.employeeName}, adjustable`}
                          </label>
                          {(periodsById[r.id]?.length ?? 0) > 0 && (
                            <SegmentedTabs
                              value={coverageModeById[r.id] ?? "ADJUSTMENT"}
                              onChange={(v) =>
                                setCoverageModeById((prev) => ({ ...prev, [r.id]: v as "ADJUSTMENT" | "REPLACEMENT" }))
                              }
                              options={[
                                { key: "ADJUSTMENT", label: "Adjustment" },
                                { key: "REPLACEMENT", label: "Replacement" },
                              ]}
                            />
                          )}
                        </div>
                        {loadingPeriodsId === r.id ? (
                          <div className="h-12 bg-muted animate-pulse rounded-lg" />
                        ) : (periodsById[r.id]?.length ?? 0) === 0 ? (
                          <p className="text-xs text-muted-foreground italic">No teaching periods fall within this leave period.</p>
                        ) : (coverageModeById[r.id] ?? "ADJUSTMENT") === "REPLACEMENT" ? (
                          (() => {
                            const replacementCandidates = intersectCandidates(periodsById[r.id]!);
                            return (
                              <div className="rounded-lg border p-2.5 space-y-2">
                                <p className="text-xs text-muted-foreground">
                                  One faculty member covers all {periodsById[r.id]!.length} affected period{periodsById[r.id]!.length === 1 ? "" : "s"} for the entire leave.
                                </p>
                                <PersonSearchSelect className="w-56" value={replacementFacultyById[r.id] ?? ""}
                                  placeholder={replacementCandidates.length ? "Select replacement faculty" : "No one is free for every period"}
                                  options={replacementCandidates.map((c) => ({ value: c.facultyId, label: nameFor("attendanceLeave", { facultyId: c.facultyId }, c.facultyName), hint: [c.facultyDepartment, (c as { ownSubject?: string }).ownSubject ? `Teaches ${(c as { ownSubject?: string }).ownSubject} here` : null].filter(Boolean).join(" · ") || undefined }))}
                                  onValueChange={(v) => setReplacementFacultyById((prev) => ({ ...prev, [r.id]: v }))} />
                                {replacementCandidates.length === 0 && (
                                  <p className="text-xs text-destructive">
                                    No single faculty member is free for every affected period. Switch to Adjustment to cover periods individually.
                                  </p>
                                )}
                              </div>
                            );
                          })()
                        ) : (
                          <div className="rounded-lg border p-2.5">
                            <PeriodCoverageGrid
                              periods={periodsById[r.id]!}
                              renderPeriod={(p, key) => (
                                <div key={key} className="space-y-1 rounded-md border p-2">
                                  <p className="text-xs font-medium leading-tight">Period {p.periodNumber}</p>
                                  <p className="text-xs leading-tight">
                                    {p.subjectName}{p.sectionName ? ` · ${p.sectionName}` : ""}
                                  </p>
                                  {p.startTime && p.endTime && (
                                    <p className="text-xs text-muted-foreground leading-tight">
                                      {formatTime12h(p.startTime)}&ndash;{formatTime12h(p.endTime)}
                                    </p>
                                  )}
                                  <PersonSearchSelect value={substitutionsById[r.id]?.[key] ?? ""} placeholder="Not covered"
                                    options={p.candidates.map((c) => ({ value: c.facultyId, label: nameFor("attendanceLeave", { facultyId: c.facultyId }, c.facultyName), hint: [c.facultyDepartment, (c as { ownSubject?: string }).ownSubject ? `Teaches ${(c as { ownSubject?: string }).ownSubject} here` : null].filter(Boolean).join(" · ") || undefined }))}
                                    onValueChange={(v) => setSubstitutionsById((prev) => ({ ...prev, [r.id]: { ...(prev[r.id] ?? {}), [key]: v } }))} />
                                </div>
                              )}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {isPrincipalOtherDecision && (
                      <div className="space-y-1.5">
                        <div className="max-w-xs space-y-1.5">
                        <label className="text-xs text-muted-foreground">Leave category (required to approve)</label>
                        <Select
                          value={categoryById[r.id] ?? grantCategoryOf(r) ?? ""}
                          onValueChange={(v) => setCategoryById((prev) => ({ ...prev, [r.id]: v as OtherLeaveCategory }))}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select category" />
                          </SelectTrigger>
                          <SelectContent>
                            {/* Maternity only for female staff with at least
                                1 completed year of service - the server
                                rejects it otherwise regardless (see the
                                APPROVE guard in applications/[id]), so this
                                keeps the picker from offering a choice that
                                can't be saved. Requesters with no gender on
                                record don't get it either. */}
                            {OTHER_LEAVE_CATEGORY_ORDER
                              .filter((c) => c !== "MATERNITY" || (r.requesterGender === "Female" && r.requesterHasOneYearService))
                              .map((c) => (
                                <SelectItem key={c} value={c}>{OTHER_LEAVE_CATEGORY_LABELS[c]}</SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">{grantCategoryOf(r) ? "Enabled by the HOD for this person. Change it only if the leave is a different type." : "Visible only in your Staff Leave History; never shown to the requester, their HOD or anyone else."}</p>
                        </div>
                        {/* The selected category's own rule (duration limits,
                            certificate/service conditions), so the sanctioning
                            terms are in front of the Principal at the moment of
                            the decision. Nothing is enforced from it - Other
                            requests aren't balance-tracked.
                            Deliberately OUTSIDE the max-w-xs wrapper above: at
                            the select's width these rules wrapped to three or
                            four lines, so it takes the card's full width and
                            reads as one. */}
                        {(categoryById[r.id] ?? grantCategoryOf(r)) && (
                          <p className="text-xs text-amber-900 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
                            {OTHER_LEAVE_CATEGORY_DESCRIPTIONS[(categoryById[r.id] ?? grantCategoryOf(r))!]}
                          </p>
                        )}
                      </div>
                    )}

                    {r.postLocked ? (
                      <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                        With the {r.approverPost?.title}. You can view this request but not decide it.
                      </p>
                    ) : r.unitRoute ? (
                      // A Functional Unit member's leave: the unit head decides it; the HOD only views it.
                      <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                        With the unit head of {r.unitRoute.approverUnitName} ({r.unitRoute.headName}). You can view this request but not decide it.
                      </p>
                    ) : (<>
                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">Remarks (optional)</label>
                      <Textarea
                        placeholder="Add a note for this decision..."
                        rows={2}
                        className="resize-none text-sm"
                        value={remarksById[r.id] ?? ""}
                        onChange={(e) => setRemarksById((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end [&>button]:min-h-10">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={actingId === r.id}
                        onClick={() => act(r, "REJECT")}
                      >
                        <X className="h-4 w-4 mr-1" /> Reject
                      </Button>
                      <Button size="sm" disabled={actingId === r.id} onClick={() => act(r, "APPROVE")}>
                        <Check className="h-4 w-4 mr-1" /> {hasNewCoverage(r)
                          ? "Send Adjustment Request"
                          : isHodOtherDecision ? "Forward to Principal" : "Approve"}
                      </Button>
                    </div>
                    </>)}
                  </CardContent>
                )}
              </Card>
            );
          })}
          {visibleRequests.length > pendingShown && (
            <Button variant="outline" className="w-full sm:w-auto" onClick={() => setPendingShown((n) => n + HISTORY_PAGE)}>
              Show More ({visibleRequests.length - pendingShown} Left)
            </Button>
          )}
        </div>
      )}

      </div>

      <div className={cn("space-y-4", view !== "approved" && "hidden")}>
      {!isLoading && approvedCount === 0 && (
        <QueueEmpty title={groupLabel ? `No approved or upcoming leave from ${groupLabel}` : "No approved or upcoming leave"} hint="Leave you can still revoke, and proof still to upload, appears here." />
      )}

      {/* Approved On Duty leaves whose requester hasn't uploaded proof at all
          (or was rejected and hasn't fixed it) - separate from the
          verification list above, which is only ever "review what's already
          been uploaded". The system already reminds them automatically 24h
          after their period ends (see api/cron/od-proof-reminders); this is
          for chasing it further, not the only way it happens. */}
      {odMissingShown.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">On Duty Proof Not Uploaded ({odMissingShown.length})</h3>
          </div>
          <p className="text-xs text-muted-foreground">These On Duty leaves have ended with no proof of duty. An automatic reminder has been or will be sent; send one yourself if it is still overdue.</p>
          <div className="divide-y rounded-lg border">
            {odMissingShown.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 p-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={r.employeeName} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-tight">{r.employeeName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(r.fromDate)} – {formatDate(r.toDate)}
                      {r.department ? ` · ${r.department}` : ""}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={odRequestingId === r.id || odRequestedIds.has(r.id)}
                  onClick={() => void requestOdProof(r)}
                >
                  <BellRing className="h-4 w-4 mr-1" />
                  {odRequestedIds.has(r.id) ? "Requested" : "Request Upload"}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Approved SCLs whose period has ended with no certificate on file yet
          (never uploaded, or rejected and not fixed) - SL never appears here,
          its certificate is purely optional. Same shape as the On Duty
          missing-proof list above, minus any pay consequence. */}
      {missingCertificatesShown.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">Certificate Not Uploaded ({missingCertificatesShown.length})</h3>
          </div>
          <p className="text-xs text-muted-foreground">These Special Casual Leaves have ended with no certificate on file. This does not affect whether the leave is paid; send a reminder if you want one on record.</p>
          <div className="divide-y rounded-lg border">
            {missingCertificatesShown.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 p-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={r.employeeName} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-tight">{r.employeeName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(r.fromDate)} – {formatDate(r.toDate)}
                      {r.department ? ` · ${r.department}` : ""}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={certificateRequestingId === r.id || certificateRequestedIds.has(r.id)}
                  onClick={() => void requestCertificate(r)}
                >
                  <BellRing className="h-4 w-4 mr-1" />
                  {certificateRequestedIds.has(r.id) ? "Requested" : "Request Upload"}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Approved active/upcoming leaves that the approver can revoke */}
      {approvedRevocableShown.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">Approved Leaves ({approvedRevocableShown.length})</h3>
          </div>
          <p className="text-xs text-muted-foreground">Ongoing or upcoming approved leaves. Revoking returns unused days to the employee&apos;s balance and removes future leave attendance marks.</p>
          <div className="divide-y rounded-lg border">
            {approvedRevocableShown.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 p-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={r.employeeName} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium leading-tight">{r.employeeName}</p>
                      <Badge variant="secondary">
                        {r.isOtherRequest && !r.leaveTypeCode ? "Other" : LEAVE_TYPE_LABELS[r.leaveTypeCode!] ?? r.leaveTypeCode}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(r.fromDate)} – {formatDate(r.toDate)} · {r.totalDays} day{r.totalDays === 1 ? "" : "s"}
                      {r.department ? ` · ${r.department}` : ""}
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:text-destructive"
                  disabled={revoking && revokeTarget?.id === r.id}
                  onClick={() => setRevokeTarget(r)}
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" />
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      </div>

      {view === "history" && (
        <div className="space-y-3">
          <SegmentedTabs value={historyStatus} onChange={(key) => { setHistoryStatus(key); setHistoryShown(HISTORY_PAGE); }} options={HISTORY_FILTERS} />
          {historyFailed ? (
            <p className="text-sm text-destructive">Unable to load the leave history. Open the tab again to retry.</p>
          ) : history === null ? (
            <div className="h-32 animate-shimmer rounded-xl bg-muted" />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{historyRows.length} past request{historyRows.length === 1 ? "" : "s"} changed in the last 60 days. Older ones are in the Leave Register.</p>
              {historyRows.length > 0 && (
                <div className="divide-y rounded-xl border">
                  {historyRows.slice(0, historyShown).map((r) => {
                    const note = r.status === "REVOKED" ? r.revokeReason : r.status === "CANCELLED" ? r.cancelReason : undefined;
                    return (
                      <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={r.employeeName} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium">{r.employeeName}</p>
                            <p className="text-xs text-muted-foreground">
                              {r.isOtherRequest && !r.leaveTypeCode ? "Other" : LEAVE_TYPE_LABELS[r.leaveTypeCode!] ?? r.leaveTypeCode} · {formatDate(r.fromDate)} to {formatDate(r.toDate)} · {r.totalDays} day{r.totalDays === 1 ? "" : "s"}
                            </p>
                            {note && <p className="break-words text-xs text-muted-foreground">{note}</p>}
                          </div>
                        </div>
                        <Badge variant={r.status === "APPROVED" ? "approved" : r.status === "REJECTED" || r.status === "REVOKED" ? "rejected" : "modified"}>
                          {LEAVE_REQUEST_STATUS_LABELS[r.status]}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
              {historyRows.length > historyShown && (
                <Button variant="outline" className="w-full sm:w-auto" onClick={() => setHistoryShown((n) => n + HISTORY_PAGE)}>Load More</Button>
              )}
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(open) => { if (!open) { setRevokeTarget(null); setRevokeReason(""); } }}
        title={`Revoke ${revokeTarget?.employeeName ?? "faculty"}'s approved leave?`}
        description="The leave status will become Revoked, any remaining future On Leave days will be cleared, deducted leave days will be restored, and the faculty member will be notified."
        confirmLabel="Revoke Leave"
        variant="destructive"
        loading={revoking}
        confirmDisabled={!revokeReason.trim()}
        onConfirm={() => void handleRevoke()}
      >
        <div className="space-y-1.5">
          <Label htmlFor="approvals-revoke-reason">Reason for revoking (visible to the faculty member)</Label>
          <Textarea
            id="approvals-revoke-reason"
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            rows={3}
            placeholder="Why are you revoking this approved leave?"
          />
        </div>
      </ConfirmDialog>
    </section>
  );
}

/** One line saying what is missing, inside a bordered panel (DESIGN.md 6). */
function QueueEmpty({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border bg-card px-4 py-8 text-center">
      <CalendarClock className="size-5 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {action}
    </div>
  );
}
