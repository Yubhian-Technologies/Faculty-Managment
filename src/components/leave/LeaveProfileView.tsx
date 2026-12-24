"use client";

import { approverOf, awaitingApprovalText } from "@/lib/leave/approvalWaiting";
import { halfEndsNote } from "@/lib/leave/leaveDayParts";
import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { dmy, formatDate, toDate } from "@/lib/utils";
import { Plus, ChevronRight, History, CalendarPlus, Download } from "lucide-react";
import { evaluateODProof } from "@/lib/leave/odProof";
import { evaluateLeaveCertificate } from "@/lib/leave/leaveCertificate";
import { PermissionRequestDialog } from "@/components/leave/PermissionRequestDialog";
import { LeaveCalendar } from "@/components/leave/LeaveCalendar";
import { LEAVE_REQUEST_STATUS_LABELS, EFFECTIVE_CATEGORY_LABELS, LEAVE_TYPE_LABELS } from "@/types/leave";
import { HANDOVER_ENABLED } from "@/lib/leave/featureFlags";
import { isLeaveRequestEditable } from "@/lib/leave/editability";
import { isLeavePeriodUnfinished } from "@/lib/leave/revocation";
import { LeaveUsageBar } from "@/components/leave/LeaveUsageBar";
import type { EffectiveLeaveCategory, LeaveRequest, LeaveRequestStatus, LeaveTypeCode, PeriodSubstitution } from "@/types/leave";

export interface BalanceEntry {
  code: LeaveTypeCode;
  label: string;
  shortLabel: string;
  color: string;
  unlimited: boolean;
  entitled?: number;
  used?: number;
  pending?: number;
  remaining?: number;
  // Earned Leave only - see LeaveBalance.carriedForward. Already folded into
  // `entitled` above; kept separately so a "6 base + 3 carried" breakdown can
  // be shown (currently only on the EL history page - see LeaveTypeHistoryView).
  carriedForward?: number;
}

interface LeaveProfileViewProps {
  uid?: string; // omit to view the signed-in user's own leave profile
  // Omit when uid is set (viewing someone else's profile read-only, e.g.
  // Principal browsing a faculty member's history) - no Apply button then.
  applyHref?: string;
  // Base path for per-type history pages - e.g. "/panel/leave/history" links
  // to "/panel/leave/history/cl", "/panel/leave/history/od", etc. Every
  // balance card below is just an entry point into that page - there is no
  // inline history list here anymore, only the OD-style "View history" link.
  historyBaseHref: string;
}

const STATUS_VARIANT: Record<LeaveRequestStatus, "pending" | "approved" | "rejected" | "modified"> = {
  PENDING_ACCEPTANCE: "pending",
  PENDING_HOD: "pending",
  PENDING_PRINCIPAL: "pending",
  PENDING_VICE_PRINCIPAL: "pending",
  PENDING_MANAGEMENT: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  CANCELLED: "modified",
  REVOKED: "rejected",
  EXPIRED: "modified",
};

export function LeaveProfileView({ uid, applyHref, historyBaseHref }: LeaveProfileViewProps) {
  const [effectiveCategory, setEffectiveCategory] = useState<EffectiveLeaveCategory | null>(null);
  const [balances, setBalances] = useState<BalanceEntry[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const qs = uid ? `?uid=${uid}` : "";

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const [balRes, reqRes] = await Promise.all([
        fetch(`/api/leave/balances${qs}`),
        fetch(`/api/leave/applications${qs}`),
      ]);
      if (balRes.ok) {
        const data = (await balRes.json()) as { effectiveCategory: EffectiveLeaveCategory; leaveTypes: BalanceEntry[] };
        setEffectiveCategory(data.effectiveCategory);
        setBalances(data.leaveTypes);
      }
      if (reqRes.ok) {
        const data = (await reqRes.json()) as { requests: LeaveRequest[] };
        setRequests(data.requests ?? []);
      }
    } catch {
      toast({ variant: "destructive", title: "Unable to load leave profile" });
    } finally {
      setIsLoading(false);
    }
  }, [qs]);

  useEffect(() => {
    load();
  }, [load]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 bg-muted animate-pulse rounded-lg" />
        ))}
      </div>
    );
  }

  const trackedBalances = balances.filter((b) => !b.unlimited);
  // OD and Summer Holidays are both "unlimited" (no balance tracked) - a
  // card per entry, not just the first (a bare .find() here would silently
  // drop whichever of the two didn't come first).
  const unlimitedBalances = balances.filter((b) => b.unlimited);

  // Every APPROVED request that hasn't run its course yet - either ongoing
  // right now, or approved for a future date not yet taken. At most one of
  // these can already be ongoing (overlapsApprovedLeave in
  // applications/route.ts POST rejects any new request whose dates overlap
  // an existing approved one), so "started" below is unambiguous.
  const today = new Date();
  const unfinishedApprovedLeaves = requests.filter((r) => {
    if (r.status !== "APPROVED") return false;
    // The automatic late check-in CL deduction is dated the day it happened but is never a day away - it must not
    // show "On leave" or turn Apply for Leave into a disabled "Leave Scheduled" button.
    if (r.isLateAttendancePenalty) return false;
    const to = toDate(r.toDate);
    if (!to) return false;
    const toEnd = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
    return toEnd >= today;
  });
  // Prefer the one actually happening right now over one merely queued up
  // for later. A Sick Leave extension submitted WHILE still on the leave
  // it extends (the normal case - you don't wait for today's leave to end
  // before asking for more) creates a second APPROVED-eventually request
  // that hasn't started yet. Picking `requests.find(...)` naively (newest
  // first) would let that not-yet-started extension silently take over as
  // "the" unfinished leave, which flips isOngoingLeave to false below and
  // hides the Extend Leave button entirely - even though the requester is
  // still on approved leave right now and should be able to extend it
  // again. Falls back to the not-yet-started one (requests is already
  // newest-first) when nothing is currently ongoing, same as before.
  const unfinishedApprovedLeave =
    unfinishedApprovedLeaves.find((r) => {
      const from = toDate(r.fromDate);
      if (!from) return false;
      const fromStart = new Date(from.getFullYear(), from.getMonth(), from.getDate());
      return fromStart <= today;
    }) ?? unfinishedApprovedLeaves[0];
  const isOngoingLeave = (() => {
    if (!unfinishedApprovedLeave) return false;
    const from = toDate(unfinishedApprovedLeave.fromDate);
    if (!from) return false;
    const fromStart = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    return fromStart <= today;
  })();
  // Several requests may be open at once - the server only refuses one that shares a day with another live request
  // (approved or waiting), so Apply for Leave stays available; Extend Leave sits beside it while a Sick / Summer leave runs.
  const canExtend = isOngoingLeave && !!unfinishedApprovedLeave &&
    (unfinishedApprovedLeave.leaveTypeCode === "SL" || unfinishedApprovedLeave.leaveTypeCode === "SH");

  // An unlimited type's (OD, Summer Holidays) count resets every calendar
  // year, same as the tracked balances above (the year comes from the
  // request's fromDate, matching how HOD/Principal approval commits a
  // balance - see applications/[id]/route.ts). "Other" is never
  // balance-tracked and never resets - it's a running lifetime count. All
  // only count APPROVED requests, not ones still pending decision.
  const currentYear = new Date().getFullYear();
  const approvedCountForCode = (code: LeaveTypeCode) =>
    requests.filter(
      (r) => r.leaveTypeCode === code && r.status === "APPROVED" && toDate(r.fromDate)?.getFullYear() === currentYear
    ).length;
  const otherApprovedCount = requests.filter((r) => r.isOtherRequest && r.status === "APPROVED").length;

  // This year's approved days, bucketed by type - unifies tracked types
  // (CL/SL/...) and the unlimited/Other ones onto the same "days" unit
  // (unlimited types otherwise only ever get an approved-COUNT above, which
  // isn't comparable to a day figure), so the usage bar below reads as one
  // consistent picture instead of mixing units.
  const usageByType = new Map<string, number>();
  for (const r of requests) {
    if (r.status !== "APPROVED" || toDate(r.fromDate)?.getFullYear() !== currentYear) continue;
    const key = r.isOtherRequest ? "OTHER" : (r.leaveTypeCode ?? "OTHER");
    usageByType.set(key, (usageByType.get(key) ?? 0) + r.totalDays);
  }
  const usageOrder = ["CL", "SL", "SCL", "EL", "OD", "SH", "OTHER"];
  const usageSegments = Array.from(usageByType, ([key, value]) => ({
    key, value, label: key === "OTHER" ? "Other" : LEAVE_TYPE_LABELS[key as LeaveTypeCode],
  }));
  const totalDaysThisYear = Array.from(usageByType.values()).reduce((a, b) => a + b, 0);
  const requestsThisYear = requests.filter((r) => toDate(r.fromDate)?.getFullYear() === currentYear);
  const statCounts = {
    total: requestsThisYear.length,
    approved: requestsThisYear.filter((r) => r.status === "APPROVED").length,
    pending: requestsThisYear.filter((r) => PENDING_STATUSES.includes(r.status)).length,
    rejected: requestsThisYear.filter((r) => r.status === "REJECTED").length,
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          {effectiveCategory && <Badge variant="secondary">{EFFECTIVE_CATEGORY_LABELS[effectiveCategory]}</Badge>}
          {unfinishedApprovedLeave && (
            <Badge variant="in_progress">
              {isOngoingLeave ? "On leave" : "Leave scheduled"} &middot;{" "}
              {formatDate(unfinishedApprovedLeave.fromDate)} - {formatDate(unfinishedApprovedLeave.toDate)}
            </Badge>
          )}
        </div>
        {/* Both actions sit together at the right. They are wrapped rather
            than left as separate children of the justify-between row above,
            where a third child pushed "Apply for Leave" into the middle of
            the header instead of next to its companion. */}
        <div className="flex items-center gap-2">
        {applyHref && canExtend && unfinishedApprovedLeave && (
          // Currently on Sick Leave / Summer Vacation (already started, not just approved for a future date): Extend
          // Leave submits a brand-new request through the normal approval chain, tagged with the request it extends.
          // The server enforces the same SL/SH-only restriction (and, for SH, the declared range) - see
          // applications/route.ts POST.
          <Button asChild size="sm" variant="outline">
            <Link href={`${applyHref}?extend=${unfinishedApprovedLeave.id}`}>
              <CalendarPlus className="h-4 w-4 mr-1" />
              Extend Leave
            </Link>
          </Button>
        )}
        {applyHref && (
          <Button asChild size="sm">
            <Link href={applyHref}>
              <Plus className="h-4 w-4 mr-1" />
              Apply for Leave
            </Link>
          </Button>
        )}
        {/* Permission for a late arrival (or a short absence inside one day).
            Deliberately not a leave type - it carries no balance and never
            reaches the monthly register - so it sits beside Apply for Leave
            rather than inside it, and stays available even when a leave is
            already scheduled, which disables the button above. Shown on the
            same condition as Apply, i.e. only on one's OWN leave page. */}
        {applyHref && <PermissionRequestDialog onSubmitted={() => void load()} />}
        </div>
      </div>

      <LeaveCalendar uid={uid} />

      <Card>
        <CardContent className="p-4">
          <div className="space-y-4">
            <div className="w-full">
              <p className="text-sm text-muted-foreground mb-1">Leaves used this year.</p>
              <LeaveUsageBar
                order={usageOrder}
                segments={usageSegments}
                totalLabel={`${totalDaysThisYear} day${totalDaysThisYear === 1 ? "" : "s"}`}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 border-t pt-4 sm:grid-cols-4">
              <div>
                <p className="text-xl font-semibold">{statCounts.total}</p>
                <p className="text-xs text-muted-foreground">Requests</p>
              </div>
              <div>
                <p className="text-xl font-semibold">{statCounts.approved}</p>
                <p className="text-xs text-muted-foreground">Approved</p>
              </div>
              <div>
                <p className="text-xl font-semibold">{statCounts.pending}</p>
                <p className="text-xs text-muted-foreground">Pending</p>
              </div>
              <div>
                <p className="text-xl font-semibold">{statCounts.rejected}</p>
                <p className="text-xs text-muted-foreground">Rejected</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {trackedBalances.map((b) => (
          <Link key={b.code} href={`${historyBaseHref}/${b.code.toLowerCase()}`}>
            <Card className="h-full hover:border-primary transition-colors">
              <CardContent className="p-4 flex flex-col justify-between h-full">
                <div>
                  <p className="text-sm text-muted-foreground">{b.label}</p>
                  {/* remaining/entitled read as one figure, at one size - the
                      entitlement was previously a separate small "of N" line
                      below the big number. */}
                  <p className="text-3xl font-bold mt-1">{b.remaining}/{b.entitled}</p>
                  {b.used ? (
                    <p className="text-xs text-muted-foreground mt-1">{b.used} used</p>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1">
                  View history <ChevronRight className="h-3.5 w-3.5" />
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}

        {unlimitedBalances.map((b) => {
          const count = approvedCountForCode(b.code);
          // Only on the OD card, and only on one's own profile - an approver
          // browsing someone else's history has nothing to upload. SH is the
          // other unlimited type and carries no proof obligation at all
          // (evaluateODProof returns NOT_APPLICABLE for it).
          const odProofsDue = !uid && b.code === "OD"
            ? requests.filter((r) => evaluateODProof(r).canUpload).length
            : 0;
          return (
            <Link key={b.code} href={`${historyBaseHref}/${b.code.toLowerCase()}`}>
              <Card className="h-full hover:border-primary transition-colors">
                <CardContent className="p-4 flex flex-col justify-between h-full">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm text-muted-foreground">{b.label}</p>
                    <CountBadge count={count} title={`${count} approved this year`} />
                  </div>
                  {/* Without this the only place an outstanding proof shows up
                      is inside the OD history list, so someone who never opens
                      it would lose pay having never been told they owed
                      anything. Derived from `requests`, already loaded above -
                      no extra fetch. */}
                  {odProofsDue > 0 && (
                    <p className="text-xs text-amber-600 dark:text-amber-500 mt-2">
                      {odProofsDue} proof{odProofsDue === 1 ? "" : "s"} of duty to upload
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1">
                    View history <ChevronRight className="h-3.5 w-3.5" />
                  </p>
                </CardContent>
              </Card>
            </Link>
          );
        })}

        {/* "Other" is a catch-all reason, not a balance-tracked LeaveTypeCode
            (see types/leave.ts) - it's never in the balances response, so
            unlike the cards above this one is always shown rather than
            derived from `balances`. */}
        <Link href={`${historyBaseHref}/other`}>
          <Card className="h-full hover:border-primary transition-colors">
            <CardContent className="p-4 flex flex-col justify-between h-full">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">Other</p>
                <CountBadge count={otherApprovedCount} title={`${otherApprovedCount} approved (all-time)`} />
              </div>
              <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1">
                View history <ChevronRight className="h-3.5 w-3.5" />
              </p>
            </CardContent>
          </Card>
        </Link>
      </div>

      <Link href={`${historyBaseHref}/all`}>
        <Card className="hover:border-primary transition-colors">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <History className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">Overall Leave History</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
          </CardContent>
        </Card>
      </Link>
    </div>
  );
}

// Small "N approved" digit chip for the OD/Other cards, which - unlike the
// tracked balance cards - have no entitled/remaining numbers of their own.
function CountBadge({ count, title }: { count: number; title: string }) {
  return (
    <span
      title={title}
      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-semibold text-foreground"
    >
      {count}
    </span>
  );
}

const PENDING_STATUSES: LeaveRequestStatus[] = ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"];

// An APPROVED request is only cancellable up until its own leave period ends
// - cancelling something already lived through doesn't make sense. Pending
// requests have no such restriction (the server enforces both the same way -
// see applications/[id]/route.ts's CANCEL branch).
/** Each substitute / handover asked for this leave and their answer, so the faculty member sees whose answer the
 *  leave is waiting on (it goes for approval only once everyone has accepted). */
function SubstituteStatus({ request }: { request: LeaveRequest }) {
  const list = request.adjustmentRequests ?? [];
  const waiting = list.filter((a) => a.status === "PENDING").length;
  const declined = list.filter((a) => a.status === "DECLINED").length;
  const pendingStage = request.status === "PENDING_ACCEPTANCE";
  return (
    <div className="mt-1.5 rounded-md border bg-muted/30 p-2 text-xs">
      <p className="font-medium text-foreground/80">
        Substitute Status
        {pendingStage && (
          <span className="font-normal text-muted-foreground">
            {" "}&middot;{" "}
            {declined > 0
              ? `${declined} declined - pick another substitute for those periods`
              : waiting > 0
                ? `waiting for ${waiting} of ${list.length} to accept; goes for approval once all accept`
                : "all accepted"}
          </span>
        )}
      </p>
      <ul className="mt-1 space-y-1">
        {list.map((a) => {
          const periods = a.periods ?? [];
          const acc = periods.filter((x) => x.status === "ACCEPTED").length;
          const dates = [...new Set(periods.map((x) => x.date).filter(Boolean))];
          return (
            <li key={`${a.kind}-${a.assigneeUid}`} className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={a.status === "ACCEPTED" ? "approved" : a.status === "DECLINED" ? "rejected" : "pending"}
                className="text-[10px] px-1.5 py-0 font-normal"
              >
                {a.status === "ACCEPTED" ? "Accepted" : a.status === "DECLINED" ? "Declined" : "Waiting"}
              </Badge>
              <span className="text-foreground/90">{a.assigneeName}</span>
              <span className="text-muted-foreground">
                {a.kind === "HANDOVER" ? "Handover" : "Substitute"}
                {periods.length > 0 && ` · ${periods.length} period${periods.length === 1 ? "" : "s"}`}
                {periods.length > 1 && acc > 0 && acc < periods.length && ` (${acc} accepted)`}
                {dates.length > 0 && ` · ${dates.map((d) => dmy(d)).join(", ")}`}
                {a.respondedAt && a.status !== "PENDING" && ` · answered ${formatDate(a.respondedAt)}`}
              </span>
              {a.status === "DECLINED" && a.declineReason && (
                <span className="w-full pl-1 text-muted-foreground">Reason: {a.declineReason}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function isCancellable(request: LeaveRequest): boolean {
  if (request.isLateAttendancePenalty) return false;
  if (PENDING_STATUSES.includes(request.status)) return true;
  if (request.status !== "APPROVED") return false;
  const to = toDate(request.toDate);
  if (!to) return false;
  const toEnd = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  return toEnd >= new Date();
}

// One line per distinct substitute, e.g. "gandhiji (24 periods), sardar (8
// periods)" - a long-running leave (a term-length "Other" request) can carry
// dozens of individual PeriodSubstitutions, so this collapses them down to
// "who", not a period-by-period dump. Whether a substitute got there via the
// Replacement toggle (one name for everything) or per-period Adjustment
// picks, this reads the same either way - see LeaveApprovalQueue's
// coverageModeById/replacementFacultyById for how these get built.
function summarizeCoverage(subs: PeriodSubstitution[]): string {
  const counts = new Map<string, number>();
  for (const s of subs) counts.set(s.substituteFacultyName, (counts.get(s.substituteFacultyName) ?? 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name} (${count} period${count === 1 ? "" : "s"})`)
    .join(", ");
}

// categoryLabel (Maternity/Family Planning/Quarantine/Extraordinary/
// Compensatory) is opt-in and passed in by the caller, never fetched here -
// only the Principal's own Staff Leave History view ever supplies it (see
// LeaveTypeHistoryView's showOtherLeaveCategory prop) so it stays invisible
// everywhere else this same row renders (the requester's own history, HOD's
// view, etc.) - see OtherLeaveCategory in src/types/leave.ts.
export function LeaveHistoryRow({
  request,
  categoryLabel,
  onCancel,
  applyHref,
  cancelling,
  onRevoke,
  revoking,
  onAdjustCoverage,
  isOwnHistory,
  onDownloadApplication,
  downloadingApplication,
}: {
  request: LeaveRequest;
  // The leave register only (HOD / Principal / VP / College Admin): downloads the filled Leave Application form.
  onDownloadApplication?: (request: LeaveRequest) => void;
  downloadingApplication?: boolean;
  categoryLabel?: string;
  // Omitted entirely when viewing someone else's history (e.g. an HOD
  // browsing a faculty member's) - the server only lets the original
  // requester cancel their own request anyway (see applications/[id]/route.ts
  // PATCH's CANCEL branch), so the button isn't offered there at all.
  onCancel?: (request: LeaveRequest) => void;
  // Same ownership gate as onCancel (own history only) - base path for the
  // Edit link, e.g. "/hod/leave/apply" (see LeaveApplyForm.tsx's editId).
  // Omitted entirely when browsing someone else's history, same as onCancel.
  applyHref?: string;
  cancelling?: boolean;
  // Approver-side revocation of an unfinished APPROVED leave (HOD/Principal/VP browsing staff history).
  onRevoke?: (request: LeaveRequest) => void;
  revoking?: boolean;
  // The reverse of onCancel: only offered to an HOD/Principal browsing
  // someone ELSE's history (see AdjustCoverageDialog) - the requester can't
  // adjust their own coverage after the fact, only their approver can. Only
  // makes sense once the request is APPROVED (see applications/[id]/route.ts's
  // ADJUST_COVERAGE branch, which rejects anything still pending/decided
  // otherwise).
  onAdjustCoverage?: (request: LeaveRequest) => void;
  // True only when this is the signed-in user's own history. Stated explicitly
  // rather than inferred from onCancel being set: the two happen to coincide
  // today, but uploading proof of duty is a separate obligation from
  // cancelling, and the server only accepts SUBMIT_OD_PROOF from the requester.
  isOwnHistory?: boolean;
}) {
  // RESIGNED/RETIRED: history is view-only - nothing that changes a request is offered.
  const readOnly = useReadOnlyAccess();
  const canCancel = !readOnly && !!onCancel && isCancellable(request);
  const canRevoke = !readOnly && !!onRevoke && request.status === "APPROVED" && !request.isLateAttendancePenalty && isLeavePeriodUnfinished(request.toDate);
  const canEdit = !readOnly && !!applyHref && isLeaveRequestEditable(request);
  const canAdjustCoverage = !readOnly && !!onAdjustCoverage && request.status === "APPROVED";
  // On Duty proof (see lib/leave/odProof.ts). Returns NOT_APPLICABLE for every
  // other type and for any OD approved before the feature existed, so the whole
  // block below simply doesn't render for them.
  const odProof = evaluateODProof(request);
  // Post-leave certificate, SL or SCL (see lib/leave/leaveCertificate.ts).
  // Returns NOT_APPLICABLE for every other type, so the block below simply
  // doesn't render for them - never affects pay, for either type.
  const certificate = evaluateLeaveCertificate(request);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium flex items-center gap-1.5 flex-wrap">
          {request.isOtherRequest && !request.leaveTypeCode ? "Other" : LEAVE_TYPE_LABELS[request.leaveTypeCode!] ?? request.leaveTypeCode}
          <span className="text-muted-foreground font-normal">&middot; {request.totalDays} day(s)</span>
          {request.isHalfDay && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">
              Half Day &middot; {request.halfDaySession === "AN" ? "Afternoon" : "Forenoon"}
            </Badge>
          )}
          {halfEndsNote(request, dmy) && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">{halfEndsNote(request, dmy)}</Badge>
          )}
          {request.extendsRequestId && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">Extension</Badge>
          )}
          {request.isLateAttendancePenalty && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">Attendance Penalty</Badge>
          )}
          {categoryLabel && (
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-normal">{categoryLabel}</Badge>
          )}
        </p>
        <p className="text-xs text-muted-foreground mt-0.5">
          {formatDate(request.fromDate)} - {formatDate(request.toDate)}
        </p>
        <p className="text-xs text-muted-foreground truncate mt-0.5">{request.reason}</p>
        {request.proofRoutedTo === "EXAM_CELL" && (
          <Badge variant="secondary" className="text-[10px] mt-0.5">Proof goes to Exam Cell</Badge>
        )}
        {!!request.periodSubstitutions?.length && (
          <p className="text-xs text-muted-foreground mt-0.5">
            <span className="font-medium text-foreground/80">Covered by:</span>{" "}
            {summarizeCoverage(request.periodSubstitutions)}
          </p>
        )}
        {!!request.pendingPeriodSubstitutions?.length && (
          <p className="text-xs mt-0.5">
            <Badge variant="pending" className="text-[10px] px-1.5 py-0 font-normal">
              {request.pendingPeriodSubstitutions.length} period(s) awaiting new substitute&rsquo;s acceptance - timetable unchanged until then
            </Badge>
          </p>
        )}
        {HANDOVER_ENABLED && !!request.handoverToName && (
          <p className="text-xs text-muted-foreground mt-0.5">
            <span className="font-medium text-foreground/80">Handover:</span> {request.handoverToName}
          </p>
        )}
        {!!request.adjustmentRequests?.length && <SubstituteStatus request={request} />}
        {isOwnHistory && !!approverOf(request.status) && (
          <p className="mt-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">{awaitingApprovalText(request.status, request.fromDate, request.unitRoute, request.approverStages)}</p>
        )}
        {request.status === "CANCELLED" && request.cancelReason && (
          <p className="text-xs text-muted-foreground mt-0.5">
            <span className="font-medium text-foreground/80">Cancellation reason:</span> {request.cancelReason}
          </p>
        )}
        {request.status === "REVOKED" && (
          <p className="text-xs text-red-700 dark:text-red-400 mt-0.5">
            <span className="font-medium">
              Revoked{request.revokedByName ? ` by ${request.revokedByName}` : ""}:
            </span>{" "}
            {request.revokeReason || "Revoked by approver"}
          </p>
        )}
        {odProof.state === "REJECTED_REUPLOAD" && request.odProofRejectionReason && (
          <p className="text-xs text-muted-foreground mt-0.5">
            <span className="font-medium text-foreground/80">Proof rejected:</span> {request.odProofRejectionReason}
          </p>
        )}
        {certificate.state === "REJECTED_REUPLOAD" && request.certificateRejectionReason && (
          <p className="text-xs text-muted-foreground mt-0.5">
            <span className="font-medium text-foreground/80">Certificate rejected:</span> {request.certificateRejectionReason}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {request.isPaidLeave !== undefined && (
          <Badge variant={request.isPaidLeave ? "approved" : "modified"}>
            {request.isPaidLeave ? "Paid" : "Unpaid"}
          </Badge>
        )}
        {!!request.lopDays && (
          <>
            <Badge variant="rejected">Extra: {request.lopDays}d</Badge>
            <Badge variant="rejected">-{request.lopDays}x</Badge>
          </>
        )}
        <Badge variant={STATUS_VARIANT[request.status]}>{LEAVE_REQUEST_STATUS_LABELS[request.status]}</Badge>
        {/* NOT_DUE stays silent - the OD period hasn't ended, so there's
            nothing owed yet and a badge would only be noise. */}
        {odProof.state === "AWAITING_UPLOAD" && (
          <Badge variant="pending">Proof due by {formatDate(odProof.proofDueBy!)}</Badge>
        )}
        {odProof.state === "PENDING_VERIFICATION" && <Badge variant="pending">Proof awaiting verification</Badge>}
        {odProof.state === "VERIFIED" && <Badge variant="approved">Proof verified</Badge>}
        {odProof.state === "REJECTED_REUPLOAD" && <Badge variant="rejected">Proof rejected</Badge>}
        {odProof.state === "OVERDUE" && <Badge variant="rejected">Proof overdue — Loss of Pay</Badge>}
        {!readOnly && isOwnHistory && odProof.canUpload && (
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" asChild>
            <Link href={`/leave/od-proof/${request.id}`}>
              {request.odProofStatus === "REJECTED" ? "Re-upload proof" : "Upload proof"}
            </Link>
          </Button>
        )}
        {/* NOT_DUE stays silent, same reasoning as OD's NOT_DUE above. */}
        {certificate.state === "AWAITING_UPLOAD" && (
          <Badge variant="outline">{certificate.required ? "Certificate required" : "Certificate optional"}</Badge>
        )}
        {certificate.state === "PENDING_VERIFICATION" && <Badge variant="pending">Certificate awaiting verification</Badge>}
        {certificate.state === "VERIFIED" && <Badge variant="approved">Certificate verified</Badge>}
        {certificate.state === "REJECTED_REUPLOAD" && <Badge variant="rejected">Certificate rejected</Badge>}
        {!readOnly && isOwnHistory && certificate.canUpload && (
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" asChild>
            <Link href={`/leave/certificate/${request.id}`}>
              {request.certificateStatus === "REJECTED" ? "Re-upload certificate" : "Add certificate"}
            </Link>
          </Button>
        )}
        {request.applyProofUrl && (
          <a
            href={request.applyProofUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-primary hover:underline"
          >
            View attached proof
          </a>
        )}
        {request.odProofUrl && (
          <a
            href={request.odProofUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-primary hover:underline"
          >
            View duty proof
          </a>
        )}
        {request.certificateUrl && (
          <a
            href={request.certificateUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-primary hover:underline"
          >
            View certificate
          </a>
        )}
        {!readOnly && !!onCancel && request.status === "PENDING_ACCEPTANCE" && request.adjustmentRequests?.some((a) => a.status === "DECLINED") && (
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" asChild>
            <Link href={`/leave/revise/${request.id}`}>Pick someone else</Link>
          </Button>
        )}
        {!!onDownloadApplication && request.status === "APPROVED" && !request.pendingPeriodSubstitutions?.length && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={downloadingApplication}
            loading={downloadingApplication}
            onClick={() => onDownloadApplication(request)}
          >
            {!downloadingApplication && <Download className="h-3.5 w-3.5 mr-1" />}
            Leave Application
          </Button>
        )}
        {canAdjustCoverage && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => onAdjustCoverage!(request)}
          >
            Adjust coverage
          </Button>
        )}
        {canEdit && (
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" asChild>
            <Link href={`${applyHref}?edit=${request.id}`}>Edit</Link>
          </Button>
        )}
        {canCancel && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
            disabled={cancelling}
            loading={cancelling}
            onClick={() => onCancel!(request)}
          >
            Cancel
          </Button>
        )}
        {canRevoke && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
            disabled={revoking}
            loading={revoking}
            onClick={() => onRevoke!(request)}
          >
            Revoke
          </Button>
        )}
      </div>
    </div>
  );
}
