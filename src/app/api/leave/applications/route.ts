export const dynamic = "force-dynamic";

import { isOfficeManaged, OFFICE_MANAGED_MESSAGE } from "@/lib/faculty/officeManaged";
import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { departmentHasHod } from "@/lib/attendance/officeUnitsServer";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { resolveStaffGender } from "@/lib/leave/identity";
import { computeEffectiveCategory } from "@/lib/leave/categoryEngine";
import { REQUESTS_COL, splitLeaveDays, loadBalances, computeEntitlement, initBalancesForYear } from "@/lib/leave/balanceEngine";
import {
  DuplicateLeaveSubmissionError, createLeaveRequestOnce,
} from "@/lib/leave/submissionGuard";
import { casualLeaveJoinError, dayLimitError } from "@/lib/leave/applicationRules";
import { loadDayOff } from "@/lib/leave/dayOff";
import { countWorkingDays, todayISODate, yearsOfService, isoDateKey } from "@/lib/leave/dayCounter";
import { expireLeaveRequests, expireStaleLeaves, isExpiredPending, withExpiry } from "@/lib/leave/expiry";
import { checkApproverRevokePermission } from "@/lib/leave/revocation";
import { istDateKey } from "@/lib/attendance/istTime";
import { clashMessage, findLeaveClash } from "@/lib/leave/overlap";
import { loadUnavailability, coverClashes, describeCoverClashes } from "@/lib/leave/availability";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { getWorkingDayWeightsForRole } from "@/lib/attendance/workingDays";
import { resolveLeaveType, resolveLeaveTypes } from "@/lib/leave/resolveLeaveTypes";
import { attachCardDetails } from "@/lib/leave/approvalCard";
import { evaluateODProof } from "@/lib/leave/odProof";
import { evaluateLeaveCertificate } from "@/lib/leave/leaveCertificate";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { categoriesByUid } from "@/lib/leave/requesterCategory";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { validatePeriodSubstitutions, type PeriodSubstitutionInput } from "@/lib/leave/periodCoverage";
import { allAdjustmentsAccepted, buildAdjustmentRequests, notifyAdjustmentAssignees, notifyPendingApprover } from "@/lib/leave/adjustmentRequests";
import { approverStageToStatus, canDecideStage, waitingStages } from "@/lib/leave/approvalRouting";
import { markPostLocked } from "@/lib/leave/postRouting";
import { resolveLeaveTarget } from "@/lib/leave/leaveTarget";
import { autoApproveLeadershipLeave } from "@/lib/leave/autoApprove";
import { listHandoverCandidates } from "@/lib/leave/handoverPool";
import { handoverableRoles } from "@/lib/leave/roleDelegation";
import { listDepartmentPeople } from "@/lib/leave/roleHandoverPool";
import { notifyRole } from "@/lib/notify";
import { pastLeaveDateError } from "@/lib/leave/backdate";
import { checkedInDayBefore, NO_WORKING_DAY_MESSAGE } from "@/lib/leave/applyChecks";
import { waitingAdjustmentClash } from "@/lib/leave/adjustmentClash";
import { dmy } from "@/lib/utils";
import { OTHER_CATEGORIES_COL } from "@/lib/leave/otherCategories";
import { grantCategories, grantUses, loadGrant, maternityRefusal, otherGrantsOn } from "@/lib/leave/otherGrants";
import { grantUseError, isLongLeave } from "@/lib/leave/otherGrantRules";
import type { AdjustmentRequest, LeaveRequest, LeaveTypeCode, PeriodSubstitution } from "@/types/leave";
import type { UserRole } from "@/types/core";

// Sorts newest-first in memory instead of chaining .orderBy() onto a
// .where() on a different field - that combination needs a Firestore
// composite index (see resolveUserDepartment's comment in
// lib/budget/departmentScope.ts for the same concern elsewhere).
function sortByCreatedAtDesc(requests: LeaveRequest[]): LeaveRequest[] {
  return [...requests].sort((a, b) => {
    const at = (a.createdAt as unknown as { toMillis?(): number })?.toMillis?.() ?? 0;
    const bt = (b.createdAt as unknown as { toMillis?(): number })?.toMillis?.() ?? 0;
    return bt - at;
  });
}

/** The HOD-enabled leave type of a grant request, shown to its approver. */
async function withGrantCategories<T extends LeaveRequest>(db: FirebaseFirestore.Firestore, collegeId: string, requests: T[]) {
  const categories = await grantCategories(db, collegeId, requests);
  return requests.map((r) => (categories.has(r.id) ? { ...r, grantCategory: categories.get(r.id) } : r));
}

// Attaches, per request, the things the approvals queue needs about the
// requester that the request document itself doesn't carry:
//
//  - their current effective category (New Joining / Vacation / Non-Vacation),
//    computed the same way the Leave Profiles roster and Leave History
//    register do, for the three-way tab split;
//  - their gender, read from their own user record, so the Principal's "Other"
//    leave-category picker can hide Maternity for anyone who isn't female;
//  - whether they've completed at least 1 year of service, off the same
//    dateOfJoining/yearsOfService rule the New Joining leave category itself
//    uses - Maternity also requires this alongside gender.
//
// Gender and service length are deliberately read live rather than copied
// onto the request at submission: both are correction-prone (gender) or
// change over time (service length), and a stale copy would decide
// eligibility from whatever was true on the day the leave was applied for.
async function attachRequesterContext(
  db: FirebaseFirestore.Firestore,
  collegeId: string,
  requests: LeaveRequest[]
): Promise<LeaveRequest[]> {
  const settings = await loadCollegeSettings(db, collegeId);
  return Promise.all(
    requests.map(async (r) => {
      const [profile, requesterGender, identity] = await Promise.all([
        getOrCreateProfile(db, collegeId, r.uid),
        resolveStaffGender(db, collegeId, r.uid),
        resolveEmployeeIdentity(db, collegeId, r.uid),
      ]);
      return {
        ...r,
        category: profile ? computeEffectiveCategory(profile, settings.newJoiningYears) : undefined,
        requesterGender,
        requesterHasOneYearService: identity ? yearsOfService(identity.dateOfJoining, new Date()) >= 1 : false,
      };
    })
  );
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const url = new URL(request.url);
    const db = getAdminDb();

    // Approval queue: pending requests awaiting this caller's action.
    if (url.searchParams.get("scope") === "approvals") {
      // A request nobody decided before its first leave day is expired: store that, and keep it out of every queue.
      await expireStaleLeaves(db, session.collegeId);
      if (session.role === "HOD") {
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        const snap = await REQUESTS_COL(session.collegeId, db)
          .where("status", "==", "PENDING_HOD")
          .get();
        const requests = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
          // Never your own (a Department Officer's leave waits here) - the PATCH handler refuses it too.
          .filter((r) => r.uid !== session.uid && !!r.department && depts.includes(r.department) && !isExpiredPending(r));
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, await withGrantCategories(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, requests)))) });
      }
      if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        // Principal sees requests routed to either Principal or Vice
        // Principal (senior override); Vice Principal sees only the ones
        // routed to them. PENDING_HOD is read too: a request with several
        // approvers carries the lowest one as its status.
        const role = session.role;
        const snap = await REQUESTS_COL(session.collegeId, db)
          .where("status", "in", ["PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL"])
          .get();
        let requests = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
          .filter((r) => canDecideStage(role, waitingStages(r)) && !isExpiredPending(r));
        // A Vice Principal's own leave request must go to the Principal, not
        // themselves - drop it from their own queue so there's nothing to
        // self-approve here (the PATCH handler below is the real guard).
        if (session.role === "VICE_PRINCIPAL") {
          requests = requests.filter((r) => r.uid !== session.uid);
        }
        requests = await markPostLocked(db, session.collegeId, requests, session.uid);
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, await withGrantCategories(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, requests)))) });
      }
      return NextResponse.json({ requests: [] });
    }

    // Leaves of the HOD's department still waiting on substitutes / handovers to accept (status PENDING_ACCEPTANCE) -
    // they reach the HOD's queue only once every one has accepted. Read-only, so the HOD can see who is holding one up.
    if (url.searchParams.get("scope") === "awaiting-cover") {
      if (session.role !== "HOD") return NextResponse.json({ requests: [] });
      await expireStaleLeaves(db, session.collegeId);
      const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
      const snap = await REQUESTS_COL(session.collegeId, db).where("status", "==", "PENDING_ACCEPTANCE").get();
      const iso = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : typeof v === "string" ? v : null);
      const cats = await categoriesByUid(db, session.collegeId, snap.docs.map((d) => String(d.get("uid") ?? "")));
      const mine = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest & { adjustmentRequests?: { kind?: string; assigneeName?: string; status?: string; periods?: { date?: string }[] }[] })
        .filter((r) => !!r.department && depts.includes(r.department) && !isExpiredPending(r));
      const requests = (await attachCardDetails(db, session.collegeId, mine))
        .map((r) => ({
          requesterDesignation: r.requesterDesignation, requesterMobileNo: r.requesterMobileNo, leaveBalance: r.leaveBalance,
          id: r.id, employeeName: r.employeeName, department: r.department, leaveTypeCode: r.leaveTypeCode,
          category: cats.get(r.uid) ?? "vacation",
          fromDate: iso(r.fromDate), toDate: iso(r.toDate), totalDays: r.totalDays, createdAt: iso(r.createdAt),
          cover: (r.adjustmentRequests ?? []).map((a) => ({
            kind: a.kind === "HANDOVER" ? "Handover" : "Substitute", assigneeName: a.assigneeName ?? "", status: a.status ?? "PENDING",
            periods: (a.periods ?? []).length, dates: [...new Set((a.periods ?? []).map((p) => p.date).filter(Boolean))] as string[],
          })),
        }));
      return NextResponse.json({ requests: requests.sort((a, b) => String(a.fromDate ?? "").localeCompare(String(b.fromDate ?? ""))) });
    }

    // On Duty proof queue: APPROVED ODs whose proof has been uploaded and is
    // waiting on this caller to verify it (see lib/leave/odProof.ts). Separate
    // from `approvals` above, which by definition only ever returns PENDING_*
    // requests - these are already approved and would never appear there.
    if (url.searchParams.get("scope") === "od-proofs") {
      // Single equality filter, everything else narrowed in memory - the same
      // no-composite-index convention the rest of this file follows. Requests
      // that predate this feature carry no odProofStatus at all, so they match
      // nothing here and are grandfathered out for free.
      const snap = await REQUESTS_COL(session.collegeId, db)
        .where("odProofStatus", "==", "PENDING_VERIFICATION")
        .get();
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
        // Never your own - the PATCH handler refuses self-verification outright,
        // so showing it here would only produce a dead button.
        .filter((r) => r.uid !== session.uid);

      if (session.role === "HOD") {
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        return NextResponse.json({
          requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(
            await attachRequesterContext(db, session.collegeId, all.filter((r) => !!r.hodAction && !!r.department && depts.includes(r.department)))
          )),
        });
      }
      if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        // Only the ones they approved themselves, so the two queues stay
        // disjoint and a Principal isn't handed every department's backlog.
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, all.filter((r) => !r.hodAction || r.unitRoute?.office)))) });
      }
      return NextResponse.json({ requests: [] });
    }

    // On Duty missing-proof list: APPROVED ODs whose period has ended 24h+
    // ago with nothing currently on file (never uploaded, or uploaded and
    // rejected and not yet fixed) - the same requests the automatic reminder
    // cron (api/cron/od-proof-reminders) has already nudged, or is about to.
    // Lets this caller see who's still outstanding and send a manual nudge
    // (PATCH action REQUEST_OD_PROOF) rather than only waiting on the cron.
    if (url.searchParams.get("scope") === "od-missing-proof") {
      const snap = await REQUESTS_COL(session.collegeId, db)
        .where("leaveTypeCode", "==", "OD")
        .where("status", "==", "APPROVED")
        .where("odProofRequired", "==", true)
        .get();
      const all = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
        .filter((r) => {
          const evaluation = evaluateODProof(r);
          return evaluation.canUpload && !evaluation.awaitingVerification;
        });

      if (session.role === "HOD") {
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        return NextResponse.json({
          requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(
            await attachRequesterContext(db, session.collegeId, all.filter((r) => !!r.hodAction && !!r.department && depts.includes(r.department)))
          )),
        });
      }
      if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, all.filter((r) => !r.hodAction || r.unitRoute?.office)))) });
      }
      return NextResponse.json({ requests: [] });
    }

    // Post-leave certificate queue: submitted SL/SCL certificates awaiting
    // this caller's review (see lib/leave/leaveCertificate.ts) - the
    // counterpart of `od-proofs` above.
    if (url.searchParams.get("scope") === "leave-certificates") {
      const snap = await REQUESTS_COL(session.collegeId, db)
        .where("certificateStatus", "==", "PENDING_VERIFICATION")
        .get();
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
        .filter((r) => r.uid !== session.uid);

      if (session.role === "HOD") {
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        return NextResponse.json({
          requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(
            await attachRequesterContext(db, session.collegeId, all.filter((r) => !!r.hodAction && !!r.department && depts.includes(r.department)))
          )),
        });
      }
      if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, all.filter((r) => !r.hodAction || r.unitRoute?.office)))) });
      }
      return NextResponse.json({ requests: [] });
    }

    // SCL missing-certificate list: APPROVED SCLs whose period has ended with
    // nothing currently on file (never uploaded, or uploaded and rejected and
    // not yet fixed) - mirrors `od-missing-proof` above. SL never appears
    // here: its certificate is purely optional, so there's nothing to chase.
    if (url.searchParams.get("scope") === "scl-missing-certificate") {
      const snap = await REQUESTS_COL(session.collegeId, db)
        .where("leaveTypeCode", "==", "SCL")
        .where("status", "==", "APPROVED")
        .get();
      const all = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
        .filter((r) => {
          const evaluation = evaluateLeaveCertificate(r);
          return evaluation.canUpload && !evaluation.awaitingVerification;
        });

      if (session.role === "HOD") {
        const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
        return NextResponse.json({
          requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(
            await attachRequesterContext(db, session.collegeId, all.filter((r) => !!r.hodAction && !!r.department && depts.includes(r.department)))
          )),
        });
      }
      if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
        return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, sortByCreatedAtDesc(await attachRequesterContext(db, session.collegeId, all.filter((r) => !r.hodAction || r.unitRoute?.office)))) });
      }
      return NextResponse.json({ requests: [] });
    }

    // Approved, not-yet-ended leaves that this approver can revoke.
    if (url.searchParams.get("scope") === "approved-revocable") {
      if (session.role !== "HOD" && session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") {
        return NextResponse.json({ requests: [] });
      }
      const hodDepts = session.role === "HOD"
        ? await resolveHodDepartments(db, session.collegeId, session.uid)
        : [];
      const todayISO = istDateKey();
      const since = new Date(new Date(`${todayISO}T00:00:00+05:30`).getTime() - 24 * 3600e3);
      let snap;
      try {
        snap = await REQUESTS_COL(session.collegeId, db)
          .where("status", "==", "APPROVED")
          .where("toDate", ">=", since)
          .get();
      } catch (err) {
        if (!(/FAILED_PRECONDITION|requires an index/i.test(String((err as Error)?.message ?? "")) || (err as { code?: number })?.code === 9)) throw err;
        snap = await REQUESTS_COL(session.collegeId, db).where("status", "==", "APPROVED").get();
      }
      const eligible = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
        .filter((r) => checkApproverRevokePermission(r, { uid: session.uid, role: session.role, hodDepts }, todayISO).ok);
      const cats = await categoriesByUid(db, session.collegeId, eligible.map((r) => r.uid));
      const ms = (v: unknown) => (v && typeof (v as { toMillis?: () => number }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0);
      const requests = eligible
        .map((r) => ({ ...r, category: cats.get(r.uid) ?? "vacation" }))
        .sort((a, b) => ms(a.fromDate) - ms(b.fromDate));
      return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, requests) });
    }

    // The approver's History tab: requests of their scope that are over (ended, rejected, cancelled, revoked, expired)
    // and changed in the last 60 days. One single-field range, so no composite index and no full-collection read.
    if (url.searchParams.get("scope") === "history") {
      if (session.role !== "HOD" && session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") {
        return NextResponse.json({ requests: [] });
      }
      await expireStaleLeaves(db, session.collegeId);
      const hodDepts = session.role === "HOD"
        ? await resolveHodDepartments(db, session.collegeId, session.uid)
        : [];
      const snap = await REQUESTS_COL(session.collegeId, db)
        .where("updatedAt", ">=", new Date(Date.now() - 60 * 24 * 3600e3))
        .get();
      const ms = (v: unknown) => (v && typeof (v as { toMillis?: () => number }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : 0);
      const todayISO = istDateKey();
      const past = snap.docs
        .map((d) => withExpiry({ id: d.id, ...d.data() } as LeaveRequest))
        .filter((r) => {
          if (r.uid === session.uid || r.isLateAttendancePenalty) return false;
          if (r.status === "APPROVED") {
            if (!ms(r.toDate) || istDateKey(new Date(ms(r.toDate))) >= todayISO) return false;
          } else if (!["REJECTED", "CANCELLED", "REVOKED", "EXPIRED"].includes(r.status)) return false;
          return session.role === "HOD" ? !!r.department && hodDepts.includes(r.department) : !r.managementAction;
        })
        .sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt))
        .slice(0, 100);
      const cats = await categoriesByUid(db, session.collegeId, past.map((r) => r.uid));
      return NextResponse.json({ requests: await attachCardDetails(db, session.collegeId, past.map((r) => ({ ...r, category: cats.get(r.uid) ?? "vacation" }))) });
    }

    const targetUid = url.searchParams.get("uid") || session.uid;
    if (!(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, targetUid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    const snap = await REQUESTS_COL(session.collegeId, db)
      .where("uid", "==", targetUid)
      .get();

    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest);
    // History: an undecided request past its first leave day reads (and is stored) as Expired.
    if (rows.some((r) => isExpiredPending(r))) await expireLeaveRequests(db, session.collegeId, rows);
    const requests = sortByCreatedAtDesc(rows.map((r) => withExpiry(r)));
    return NextResponse.json({ requests });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/applications GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const body = (await readJsonBody(request)) as {
      leaveTypeCode?: LeaveTypeCode;
      isOtherRequest?: boolean;
      fromDate?: string;
      toDate?: string;
      isHalfDay?: boolean;
      halfDaySession?: "FN" | "AN";
      firstDayHalf?: "AN" | null;
      lastDayHalf?: "FN" | null;
      reason?: string;
      extendsRequestId?: string;
      periodSubstitutions?: PeriodSubstitutionInput[];
      handoverToUid?: string;
      // Role handover for seat-holders: who acts in the requester's seats
      // during the leave (see lib/leave/roleDelegation.ts).
      roleHandoverToUid?: string;
      roleHandoverDepartment?: string;
      placeOfVisit?: string;
      pointOfContact?: string;
      // SCL only - the URL /api/upload/leave-apply-proof just returned.
      proofUrl?: string;
      // An "Other" request under a leave type the HOD enabled (lib/leave/otherGrants.ts).
      otherGrantId?: string;
    };

    if (!body.fromDate || !body.toDate || !body.reason?.trim()) {
      return NextResponse.json({ error: "fromDate, toDate and reason are required" }, { status: 400 });
    }
    if (!body.leaveTypeCode && !body.isOtherRequest) {
      return NextResponse.json({ error: "leaveTypeCode or isOtherRequest is required" }, { status: 400 });
    }
    // On Duty needs the place of visit. The contact person is no longer asked for (a value still sent is kept).
    if (body.leaveTypeCode === "OD" && !body.placeOfVisit?.trim()) {
      return NextResponse.json({ error: "Place of visit is required for On Duty" }, { status: 400 });
    }

    const db = getAdminDb();
    if (await isOfficeManaged(db, session.collegeId, session)) {
      return NextResponse.json({ error: OFFICE_MANAGED_MESSAGE }, { status: 403 });
    }
    const [profile, identity, existingSnap] = await Promise.all([
      getOrCreateProfile(db, session.collegeId, session.uid),
      resolveEmployeeIdentity(db, session.collegeId, session.uid),
      REQUESTS_COL(session.collegeId, db).where("uid", "==", session.uid).get(),
    ]);
    if (!profile || !identity) {
      return NextResponse.json({ error: "Employee record not found" }, { status: 404 });
    }
    // Several requests may be open at once, but never for the same day (checked below against approved AND waiting
    // requests; an undecided one past its start date is expired and no longer counts). Store those expiries first.
    await expireLeaveRequests(db, session.collegeId, existingSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest));

    // "Extend Leave" (see LeaveProfileView.tsx / LeaveApplyForm.tsx) - this is
    // otherwise a completely normal new request (own approval chain, own
    // balance/LOP handling), just tagged with which of the requester's own
    // already-APPROVED requests it's extending, so the approver has context
    // and the requester's history shows the link. Only ever points at one of
    // their own APPROVED requests - never someone else's, and never a
    // still-pending or rejected one (nothing to "extend" there). Sick Leave
    // (no planned return date up front) and Summer Vacation (may only have
    // taken part of the declared range) only - every other type has a
    // planned return date decided up front, so there's nothing to extend
    // (the client already only offers the button for these two - see
    // LeaveProfileView.tsx - this is the server-side guard). A Summer
    // Holidays extension is still bounded by the declared range - see the
    // leaveTypeCode === "SH" check further below, which applies the same way
    // whether this is a fresh request or an extension.
    if (body.extendsRequestId) {
      const source = existingSnap.docs.find((d) => d.id === body.extendsRequestId);
      const sourceData = source?.data() as LeaveRequest | undefined;
      if (!source || sourceData?.status !== "APPROVED") {
        return NextResponse.json({ error: "The leave request you're trying to extend was not found" }, { status: 400 });
      }
      if (sourceData.leaveTypeCode !== "SL" && sourceData.leaveTypeCode !== "SH") {
        return NextResponse.json({ error: "Only Sick Leave and Summer Vacation can be extended" }, { status: 400 });
      }
    }

    const settings = await loadCollegeSettings(db, session.collegeId);
    const effectiveCategory = computeEffectiveCategory(profile, settings.newJoiningYears);

    let leaveType = null;
    if (body.leaveTypeCode) {
      leaveType = resolveLeaveType(settings.leaveTypeRuleOverrides, body.leaveTypeCode, await loadGroupLeavePolicy(db)) ?? null;
      if (!leaveType?.isActive || !leaveType.rules.eligibleCategories.includes(effectiveCategory)) {
        return NextResponse.json({ error: "This leave type isn't available to you." }, { status: 400 });
      }
      if (leaveType.rules.eligibleGenders) {
        const gender = await resolveStaffGender(db, session.collegeId, session.uid);
        if (!gender || !leaveType.rules.eligibleGenders.includes(gender)) {
          return NextResponse.json({ error: "This leave type isn't available for your gender profile" }, { status: 400 });
        }
      }
      if (leaveType.rules.reasonOptions?.length && !leaveType.rules.allowCustomReason) {
        if (!leaveType.rules.reasonOptions.some((o) => o.label === body.reason!.trim())) {
          return NextResponse.json({ error: "Pick one of the listed reasons for this leave type" }, { status: 400 });
        }
      }
    }
    // Which department a supporting document for this reason should go to -
    // Exam Cell for an exam-duty reason, HOD otherwise (see LeaveReasonOption
    // in types/leave.ts and Settings > Leave Policy). A custom/free-text
    // reason (no matching configured option) always defaults to HOD.
    const proofRoutedTo = leaveType?.rules.reasonOptions?.find((o) => o.label === body.reason!.trim())?.proofRoutedTo ?? "HOD";
    if (body.isHalfDay && !leaveType?.rules.halfDayAllowed) {
      return NextResponse.json({ error: "Half day isn't available for this leave type" }, { status: 400 });
    }
    if (body.isHalfDay && body.halfDaySession !== "FN" && body.halfDaySession !== "AN") {
      return NextResponse.json({ error: "Select forenoon or afternoon for a half day request" }, { status: 400 });
    }
    // A range with a half day at an end (1.5, 2.5 ... days): only "first day afternoon only" / "last day forenoon only",
    // only on a range, only for a leave type that allows half days.
    const firstDayHalf = !body.isHalfDay && body.firstDayHalf === "AN" ? "AN" as const : undefined;
    const lastDayHalf = !body.isHalfDay && body.lastDayHalf === "FN" ? "FN" as const : undefined;
    if ((body.firstDayHalf && body.firstDayHalf !== "AN") || (body.lastDayHalf && body.lastDayHalf !== "FN")) {
      return NextResponse.json({ error: "The first day can only start in the afternoon, and the last day can only end at the forenoon." }, { status: 400 });
    }
    if ((firstDayHalf || lastDayHalf) && !leaveType?.rules.halfDayAllowed) {
      return NextResponse.json({ error: "Half day isn't available for this leave type" }, { status: 400 });
    }
    if ((firstDayHalf || lastDayHalf) && body.fromDate === body.toDate) {
      return NextResponse.json({ error: "For one date, choose Half Day instead." }, { status: 400 });
    }

    const fromDate = new Date(body.fromDate);
    const toDate = new Date(body.toDate);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || toDate < fromDate) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
    }

    // Earned Leave is only available once Casual Leave is fully used up for
    // the year - a hard block, not just a UI nudge (LeaveApplyForm.tsx hides
    // EL from the dropdown for the same reason, but the server is the actual
    // guard). Mirrors the exact `entitled - used - pending` formula GET
    // /api/leave/balances computes, via the same two balanceEngine calls, so
    // this can never disagree with what the Apply form displayed.
    if (body.leaveTypeCode === "EL") {
      const clType = resolveLeaveType(settings.leaveTypeRuleOverrides, "CL", await loadGroupLeavePolicy(db));
      if (clType) {
        const clYear = fromDate.getFullYear();
        await initBalancesForYear(db, session.collegeId, session.uid, profile, settings.newJoiningYears, clYear, [clType]);
        const clBalances = await loadBalances(db, session.collegeId, session.uid, clYear);
        const clBalance = clBalances.find((b) => b.leaveTypeCode === "CL");
        const entitled = clBalance?.entitled ?? computeEntitlement(clType, effectiveCategory);
        const used = clBalance?.used ?? 0;
        const pending = clBalance?.pending ?? 0;
        if (Math.max(0, entitled - used - pending) > 0) {
          return NextResponse.json(
            { error: "Earned Leave is only available once your Casual Leave balance is fully used" },
            { status: 400 }
          );
        }
      }
    }

    // SCL requires supporting evidence attached BEFORE the leave (mandatory,
    // unlike SL's optional POST-leave certificate - see
    // lib/leave/leaveCertificate.ts for that separate, after-the-fact flow).
    // Uploaded via /api/upload/leave-apply-proof, a uid-keyed route with no
    // pre-existing LeaveRequest to validate against (there isn't one yet).
    // SL may also attach a doctor's prescription up front, but it's optional -
    // only validated when supplied.
    if (body.leaveTypeCode === "SCL" || (body.leaveTypeCode === "SL" && body.proofUrl)) {
      const expectedPrefix = `leave-proofs/${session.collegeId}/${session.uid}/apply/`;
      if (
        !body.proofUrl?.startsWith("https://firebasestorage.googleapis.com/") ||
        !body.proofUrl.includes(encodeURIComponent(expectedPrefix))
      ) {
        return NextResponse.json(
          {
            error: body.leaveTypeCode === "SCL"
              ? "Supporting evidence is required for Special Casual Leave"
              : "Invalid document upload",
          },
          { status: 400 }
        );
      }
    }
    // Calendar span, not the working-day count - a stretch across a weekend
    // is still one long request even though Saturday/Sunday may not draw
    // down balance.
    const requestSpanDays = Math.round((toDate.getTime() - fromDate.getTime()) / 86400000) + 1;
    if (!body.isHalfDay && leaveType?.rules.maxConsecutiveDays && requestSpanDays > leaveType.rules.maxConsecutiveDays) {
      return NextResponse.json(
        { error: `This leave type can't be applied for more than ${leaveType.rules.maxConsecutiveDays} consecutive day(s)` },
        { status: 400 }
      );
    }
    if (
      leaveType?.rules.minAdvanceNoticeDays && !body.extendsRequestId && body.leaveTypeCode !== "SH"
    ) {
      const noticeDays = Math.round((fromDate.getTime() - new Date(todayISODate()).getTime()) / 86400000);
      if (noticeDays < leaveType.rules.minAdvanceNoticeDays) {
        return NextResponse.json(
          { error: `This leave type requires at least ${leaveType.rules.minAdvanceNoticeDays} day(s) advance notice` },
          { status: 400 }
        );
      }
    }
    if (leaveType?.rules.maxRequestsPerMonth) {
      const sameMonthCount = existingSnap.docs.filter((d) => {
        const r = d.data() as LeaveRequest;
        if (r.leaveTypeCode !== body.leaveTypeCode || r.status === "REJECTED" || r.status === "CANCELLED" || r.status === "REVOKED" || r.status === "EXPIRED") return false;
        const rFrom = (r.fromDate as unknown as { toDate(): Date }).toDate();
        return rFrom.getFullYear() === fromDate.getFullYear() && rFrom.getMonth() === fromDate.getMonth();
      }).length;
      if (sameMonthCount >= leaveType.rules.maxRequestsPerMonth) {
        return NextResponse.json(
          { error: `You've already reached this leave type's limit of ${leaveType.rules.maxRequestsPerMonth} request(s) this month` },
          { status: 400 }
        );
      }
    }
    // A window with no appliesToTypes blocks everything, including an "Other"
    // request (no leaveTypeCode); one scoped to specific types never blocks
    // an Other request, since there's no code to match against.
    const blackoutHit = (settings.leaveBlackoutWindows ?? []).find((w) => {
      if (w.appliesToTypes && !(body.leaveTypeCode && w.appliesToTypes.includes(body.leaveTypeCode))) return false;
      return body.fromDate! <= w.toDate && w.fromDate <= body.toDate!;
    });
    if (blackoutHit) {
      return NextResponse.json(
        { error: `Leave can't be applied between ${blackoutHit.fromDate} and ${blackoutHit.toDate} - ${blackoutHit.reason}` },
        { status: 400 }
      );
    }
    // Summer Vacation is bounded by whatever range(s) College Office has
    // declared (see the Holidays page's "Summer Vacation" section) rather
    // than the usual "not before today" rule - an already-started declared
    // range is expected, not backdating, but the requester's chosen From/To
    // must still fall entirely within a real declared range (the client
    // clamps the date pickers to this too - see LeaveApplyForm.tsx - this is
    // the actual guard against someone bypassing that and posting arbitrary
    // dates under leaveTypeCode "SH").
    if (body.leaveTypeCode === "SH") {
      const summerSnap = await db.collection("colleges").doc(session.collegeId).collection("summerHolidays").get();
      const withinDeclaredRange = summerSnap.docs.some((d) => {
        const s = d.data() as { fromDate?: FirebaseFirestore.Timestamp; toDate?: FirebaseFirestore.Timestamp };
        const rangeFrom = s.fromDate?.toDate();
        const rangeTo = s.toDate?.toDate();
        return !!rangeFrom && !!rangeTo && fromDate >= rangeFrom && toDate <= rangeTo;
      });
      if (!withinDeclaredRange) {
        return NextResponse.json(
          { error: "Summer Vacation dates must fall within a range declared by College Office" },
          { status: 400 }
        );
      }
    } else {
      const pastError = pastLeaveDateError(body.leaveTypeCode, body.fromDate, body.toDate, todayISODate());
      if (pastError) return NextResponse.json({ error: pastError }, { status: 400 });
      const workedDay = await checkedInDayBefore(db, session.collegeId, session.uid, body.fromDate, body.toDate, todayISODate(), { isHalfDay: !!body.isHalfDay, halfDaySession: body.halfDaySession, firstDayHalf, lastDayHalf });
      if (workedDay) return NextResponse.json({ error: `You checked in on ${dmy(workedDay)}, so leave cannot be applied for that whole day.` }, { status: 400 });
    }
    // No two live requests (approved or waiting for a decision) may cover the same day - a forenoon leave and an
    // afternoon leave on one day are fine. createLeaveRequestOnce repeats this check inside the create transaction.
    const clash = findLeaveClash(
      existingSnap.docs.map((d) => d.data() as LeaveRequest),
      { fromDate: body.fromDate, toDate: body.toDate, isHalfDay: !!body.isHalfDay, halfDaySession: body.halfDaySession, firstDayHalf, lastDayHalf },
    );
    if (clash) return NextResponse.json({ error: clashMessage(clash) }, { status: 400 });
    // Sundays and declared holidays within the range were never working days
    // to begin with, so they don't draw down balance - see countWorkingDays.
    // workingDayWeights is the inverse exception: a Sunday this requester's
    // own role is specifically required to work on (see Working Days in
    // academics/holidays/page.tsx) still draws down balance like any
    // other working day - at full weight, or half if that override is itself
    // a half day.
    const [holidayDates, workingDayWeights] = await Promise.all([
      getHolidayDateKeys(db, session.collegeId, fromDate, toDate, identity.department),
      getWorkingDayWeightsForRole(db, session.collegeId, fromDate, toDate, session.role as UserRole),
    ]);
    const totalDays = countWorkingDays(fromDate, toDate, holidayDates, body.isHalfDay, workingDayWeights, { firstDayHalf, lastDayHalf });
    if (countWorkingDays(fromDate, toDate, holidayDates, false, workingDayWeights) <= 0) {
      return NextResponse.json({ error: NO_WORKING_DAY_MESSAGE }, { status: 400 });
    }

    // Earned Leave from 3 days, Casual Leave up to 3 and never joined to another leave (lib/leave/applicationRules.ts).
    const overLimit = dayLimitError(body.leaveTypeCode, totalDays);
    if (overLimit) return NextResponse.json({ error: overLimit }, { status: 400 });
    const isDayOff = await loadDayOff(db, session.collegeId, fromDate, toDate, identity.department, session.role as UserRole);
    const joinError = (others: LeaveRequest[]) => casualLeaveJoinError(
      { leaveTypeCode: body.leaveTypeCode, fromDate: body.fromDate!, toDate: body.toDate!, isHalfDay: !!body.isHalfDay, halfDaySession: body.halfDaySession, firstDayHalf, lastDayHalf, totalDays },
      others, isDayOff, todayISODate(),
    );
    const joinedTo = joinError(existingSnap.docs.map((d) => d.data() as LeaveRequest));
    if (joinedTo) return NextResponse.json({ error: joinedTo }, { status: 400 });

    // Insufficient balance never blocks submission - days beyond what's
    // remaining are accepted and split into Loss of Pay at approval time
    // (see splitLeaveDays in applications/[id]/route.ts). The Apply form
    // warns the requester about this before they submit, but doesn't block it.

    // "Other" with the college's switch on: only under a leave type the HOD (or Principal / VP) enabled.
    let grant: Awaited<ReturnType<typeof loadGrant>> = null;
    if (body.isOtherRequest && await otherGrantsOn(db, session.collegeId)) {
      grant = body.otherGrantId ? await loadGrant(db, session.collegeId, body.otherGrantId) : null;
      if (!grant) return NextResponse.json({ error: "Select a leave type your HOD has enabled for you." }, { status: 400 });
      const used = (await grantUses(db, session.collegeId, [grant.id])).has(grant.id);
      const refused = grantUseError(grant, { uid: session.uid, fromDate: body.fromDate.slice(0, 10), toDate: body.toDate.slice(0, 10), used })
        ?? (grant.category === "MATERNITY" ? await maternityRefusal(db, session.collegeId, session.uid) : null);
      if (refused) return NextResponse.json({ error: refused }, { status: 400 });
    }
    // Over 15 days the classes move by replacement (lib/leave/longLeaveReplacement.ts), not period by period.
    const longLeave = !!grant && isLongLeave(body.fromDate.slice(0, 10), body.toDate.slice(0, 10));

    // For every type ("Other" included), a teaching faculty member must name
    // a substitute for every one of their own TimetableSlots that falls
    // within this range before the request can be submitted at all - see
    // lib/leave/periodCoverage.ts. The HOD may still adjust the picks when
    // deciding (PROPOSE_COVERAGE in applications/[id]/route.ts).
    let periodSubstitutions: PeriodSubstitution[] | undefined;
    if (identity.isTeachingStaff && identity.department) {
      const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, session.uid);

      // An already-accepted substitute (covering someone else's periods in
      // this same date range) could otherwise independently apply for and
      // get their own leave approved over the same dates - the period they
      // committed to cover would keep showing them as the covering faculty
      // while they're themselves on leave, with nobody notified.
      // A back-dated (sick) leave arranges cover only from today: the earlier classes are over.
      const todayISO = todayISODate();
      const backDated = isoDateKey(fromDate) < todayISO;
      const coverFrom = backDated ? new Date(todayISO) : fromDate;
      const coverSpan = { isHalfDay: !!body.isHalfDay, halfDaySession: body.halfDaySession, firstDayHalf: backDated ? undefined : firstDayHalf, lastDayHalf };
      const stillToCome = isoDateKey(toDate) >= todayISO;

      const unavailability = stillToCome ? await loadUnavailability(db, session.collegeId, isoDateKey(coverFrom), isoDateKey(toDate)) : null;
      // Only a class they cover on a day (or half) the leave actually takes away.
      const clashes = unavailability ? coverClashes(unavailability, facultyMemberId, {
        fromISO: isoDateKey(coverFrom), toISO: isoDateKey(toDate), ...coverSpan,
      }) : [];
      if (clashes.length) return NextResponse.json({ error: describeCoverClashes(clashes) }, { status: 400 });

      if (!longLeave && stillToCome) {
        const result = await validatePeriodSubstitutions({
          db, collegeId: session.collegeId, facultyMemberId, department: identity.department,
          fromDate: coverFrom, toDate, holidayDates,
          submitted: body.periodSubstitutions ?? [],
          mode: "FULL",
          // Only the periods in the half on leave need a substitute.
          coverageOptions: { span: coverSpan },
        });
        if (!result.ok) {
          return NextResponse.json({ error: result.error }, { status: 400 });
        }
        const adjusted = await waitingAdjustmentClash(db, session.collegeId, facultyMemberId, result.resolved);
        if (adjusted) return NextResponse.json({ error: adjusted }, { status: 400 });
        if (result.resolved.length > 0) periodSubstitutions = result.resolved;
      }
    }

    // Optional handover/point-of-contact pick - any requester, teaching or
    // not, drawn from the pool for their own role.
    let handover: { uid: string; name: string } | null = null;
    if (body.handoverToUid) {
      if (body.handoverToUid === session.uid) {
        return NextResponse.json({ error: "You can't hand over to yourself" }, { status: 400 });
      }
      // Same role-based pool the picker was filled from (lib/leave/handoverPool.ts),
      // re-checked against these exact dates: someone may have gone on leave
      // between the form loading and this submission.
      const pool = await listHandoverCandidates(
        db, session.collegeId,
        { uid: session.uid, role: session.role, department: identity.department ?? "" },
        { fromISO: body.fromDate, toISO: body.toDate }
      );
      const chosen = pool.find((c) => c.uid === body.handoverToUid);
      if (!chosen) {
        return NextResponse.json(
          { error: "Pick a handover contact from the list offered for your role who is available on these dates" },
          { status: 400 }
        );
      }
      handover = { uid: chosen.uid, name: chosen.name };
    }

    let roleHandover: {
      uid: string; name: string; roles: string[]; departments: string[];
    } | null = null;
    if (body.roleHandoverToUid) {
      if (body.roleHandoverToUid === session.uid) {
        return NextResponse.json({ error: "You can't hand your role over to yourself" }, { status: 400 });
      }
      const me = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      const myData = me.data() as { role?: string; seatRoles?: string[]; department?: string; departments?: string[] } | undefined;
      const roles = handoverableRoles(myData);
      if (roles.length === 0) {
        return NextResponse.json({ error: "You don't hold a role that can be handed over" }, { status: 400 });
      }
      const department = body.roleHandoverDepartment?.trim() ?? "";
      const person = department
        ? (await listDepartmentPeople(db, session.collegeId, department, session.uid)).find((p) => p.uid === body.roleHandoverToUid)
        : undefined;
      if (!person) {
        return NextResponse.json({ error: "Pick someone from the chosen department" }, { status: 400 });
      }
      const departments = roles.includes("HOD")
        ? Array.from(new Set(
            (myData?.departments?.length ? myData.departments : [myData?.department ?? ""]).map((n) => n.trim()).filter(Boolean)
          ))
        : [];
      roleHandover = { uid: person.uid, name: person.name, roles, departments };
    }

    const now = new Date();
    // Faculty (PANEL_MEMBER - covers both Teaching and Technical designations)
    // always report to their department's HOD. Supporting Staff (COLLEGE_STAFF,
    // Non-Technical only) report to an HOD only if assigned to a department;
    // ACADEMICS/IQAC_COORDINATOR/T_AND_P/R_AND_D and any remaining label-only
    // COLLEGE_STAFF logins (Librarian, etc.) have no department and no HOD
    // above them - those correctly skip straight to PENDING_PRINCIPAL, same
    // as Vice Principal/office-leadership roles applying for their own leave.
    // A PRINCIPAL's own leave skips PENDING_PRINCIPAL too - there's no one
    // else within the college to decide it, so it goes straight to the
    // global MANAGEMENT role instead (see /api/management/leave-approvals).
    // Which tier a request goes to first is now the college's own setting
    // (Settings > Leave Approval Routing) - the defaults are exactly the rule
    // described above. See lib/leave/approvalRouting.ts.
    // Several approvers may be set for a role; escalations past the HOD are applied too (lib/leave/leaveTarget.ts).
    const { stages, unitRoute, approverPost, autoApproval, forwardTo } = await resolveLeaveTarget(db, session.collegeId, {
      uid: session.uid, routing: settings.leaveApprovalRouting, postRouting: settings.leavePostRouting, heldRoles: session.roles ?? [session.role],
      fallbackRole: session.role, department: identity.department, leaveType, totalDays, year: fromDate.getFullYear(),
    });
    const postAcceptanceStatus = approverStageToStatus(stages[0]);

    // Every named substitute/handover person must accept before this can
    // reach postAcceptanceStatus's actual approver - see types/leave.ts's
    // PENDING_ACCEPTANCE. Skipped entirely (starts straight at
    // postAcceptanceStatus, exactly as before this feature existed) when
    // there's nothing to accept.
    const adjustmentRequests: AdjustmentRequest[] = await buildAdjustmentRequests(
      db, session.collegeId, periodSubstitutions, handover
    );
    const initialStatus = allAdjustmentsAccepted(adjustmentRequests) ? postAcceptanceStatus : "PENDING_ACCEPTANCE";

    const newRequest: Omit<LeaveRequest, "id"> = {
      collegeId: session.collegeId,
      uid: session.uid,
      employeeName: identity.name,
      ...(identity.department ? { department: identity.department } : {}),
      ...(body.leaveTypeCode ? { leaveTypeCode: body.leaveTypeCode } : {}),
      isOtherRequest: body.isOtherRequest || false,
      ...(grant ? { otherGrantId: grant.id } : {}),
      ...(longLeave ? { isLongLeave: true } : {}),
      ...(body.extendsRequestId ? { extendsRequestId: body.extendsRequestId } : {}),
      // Available on every leave type now (was OD-only) - still required for
      // OD specifically (see the validation above), optional elsewhere.
      ...(body.placeOfVisit?.trim() ? { placeOfVisit: body.placeOfVisit.trim() } : {}),
      ...(body.pointOfContact?.trim() ? { pointOfContact: body.pointOfContact.trim() } : {}),
      // SCL only - already validated as required and path-checked above.
      ...((body.leaveTypeCode === "SCL" || body.leaveTypeCode === "SL") && body.proofUrl ? { applyProofUrl: body.proofUrl } : {}),
      ...(periodSubstitutions ? { periodSubstitutions } : {}),
      ...(handover ? { handoverToUid: handover.uid, handoverToName: handover.name } : {}),
      ...(roleHandover
        ? {
            roleHandoverToUid: roleHandover.uid,
            roleHandoverToName: roleHandover.name,
            roleHandoverRoles: roleHandover.roles,
            roleHandoverDepartments: roleHandover.departments,
            roleHandoverFrom: body.fromDate,
            roleHandoverTo: body.toDate,
          }
        : {}),
      ...(adjustmentRequests.length > 0 ? { adjustmentRequests, postAcceptanceStatus } : {}),
      fromDate: fromDate as unknown as LeaveRequest["fromDate"],
      toDate: toDate as unknown as LeaveRequest["toDate"],
      totalDays,
      isHalfDay: body.isHalfDay || false,
      ...(body.isHalfDay ? { halfDaySession: body.halfDaySession } : {}),
      ...(firstDayHalf ? { firstDayHalf } : {}),
      ...(lastDayHalf ? { lastDayHalf } : {}),
      reason: body.reason.trim(),
      // Only stored when it's the non-default target - HOD is implicit
      // whenever this is absent (see LeaveReasonOption's own doc-comment).
      ...(proofRoutedTo === "EXAM_CELL" ? { proofRoutedTo } : {}),
      status: initialStatus,
      ...(stages.length > 1 ? { approverStages: stages } : {}),
      ...(unitRoute ? { unitRoute } : {}),
      ...(approverPost ? { approverPost } : {}),
      ...(forwardTo ? { forwardTo } : {}),
      ...(autoApproval ? { autoApproval } : {}),
      createdAt: now as unknown as LeaveRequest["createdAt"],
      updatedAt: now as unknown as LeaveRequest["updatedAt"],
    };

    // The same-day check above is only an early, cheap rejection - this is the authoritative one, in the same
    // transaction as the create, so two submissions landing together can't both pass it.
    const createdId = await createLeaveRequestOnce(db, session.collegeId, session.uid, newRequest, joinError);
    const ref = { id: createdId };
    // The category is kept off the request (lib/leave/otherCategories.ts), like the one the Principal records.
    if (grant) {
      await OTHER_CATEGORIES_COL(session.collegeId, db).doc(createdId).set({
        id: createdId, collegeId: session.collegeId, uid: session.uid, category: grant.category,
        setBy: grant.enabledBy, setByName: grant.enabledByName, setAt: now,
      });
    }
    if (initialStatus === "PENDING_ACCEPTANCE") {
      await notifyAdjustmentAssignees(db, session.collegeId, newRequest);
      // The approver hears about it at once, not only when the substitutes have accepted.
      await notifyPendingApprover(db, session.collegeId, postAcceptanceStatus, newRequest, { title: "Leave Applied", note: "The substitutes have not accepted yet." });
    }
    // A Registrar / Vice Chancellor / Pro Vice Chancellor's own leave is approved now (lib/leave/autoApprove.ts).
    const autoApproved = initialStatus !== "PENDING_ACCEPTANCE" && await autoApproveLeadershipLeave(db, session.collegeId, createdId);
    if (initialStatus !== "PENDING_ACCEPTANCE" && !autoApproved) {
      // Nothing named to accept first - it's already sitting with its
      // approver, so they need to hear about it now, not just via
      // LEAVE_APPLIED's audit-log trail.
      await notifyPendingApprover(db, session.collegeId, initialStatus, newRequest);
    }
    // Office-Only Faculty: the College Office is told of the request (the Principal decides it).
    if (!autoApproved && !unitRoute && await officeOnlyBlock(db, session.collegeId, { uid: session.uid })) {
      await notifyRole(
        db, session.collegeId, "COLLEGE_OFFICE", "LEAVE_APPLIED_OFFICE_ONLY", "Leave Applied (Office-Only Faculty)",
        `${identity.name} (Office-Only) applied for ${totalDays} day(s) of leave. It is with the Principal for a decision.`,
      ).catch(() => undefined);
    }
    // An exam-duty reason also tells Exam Cell directly, on top of whatever
    // approval-chain notification already fired above - they're not in that
    // chain, but the reason names them as who should see the proof.
    if (proofRoutedTo === "EXAM_CELL") {
      await notifyRole(
        db, session.collegeId, "EXAM_CELL", "LEAVE_PROOF_ROUTED_TO_EXAM_CELL",
        "Leave filed for an exam-duty reason",
        `${identity.name} applied for leave citing "${body.reason.trim()}" - proof for this should be routed to Exam Cell.`,
      );
    }

    // Balance is only committed on final approval (see [id]/route.ts) - a
    // pending/unapproved request never reduces the visible remaining count.

    await writeAuditLogSafe(db, session.collegeId, { action: "LEAVE_APPLIED", performedBy: session.uid, performedByName: identity.name, targetId: ref.id, details: { leaveTypeCode: body.leaveTypeCode ?? "OTHER", totalDays } });

    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof DuplicateLeaveSubmissionError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[leave/applications POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
