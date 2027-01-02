import { waitingStages } from "@/lib/leave/approvalRouting";
import { postHolder } from "@/lib/leave/postRouting";
import { decideByText } from "@/lib/leave/approvalWaiting";
import type { Firestore } from "firebase-admin/firestore";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { notify, notifyRole, getDepartmentHeadUids } from "@/lib/notify";
import { parentHeadUids } from "@/lib/departments/hodTree";
import type { AdjustmentPeriodStatus, AdjustmentRequest, AdjustmentResponseStatus, LeaveRequest, LeaveRequestStatus, PeriodSubstitution } from "@/types/leave";

// Builds one PENDING AdjustmentRequest per distinct substitute named in
// `periodSubstitutions` - bundling every period they're covering into a
// single accept/decline notification, never one per period (they can still
// accept/decline individual periods within that one entry - see
// deriveSubstituteStatus below) - plus one more for the optional handover/
// point-of-contact pick, if any. A substitute who's also the handover pick
// only gets the one (SUBSTITUTE) entry, not a duplicate.
export async function buildAdjustmentRequests(
  db: Firestore,
  collegeId: string,
  periodSubstitutions: PeriodSubstitution[] | undefined,
  handover: { uid: string; name: string } | null
): Promise<AdjustmentRequest[]> {
  const out: AdjustmentRequest[] = [];
  const seenUids = new Set<string>();
  if (periodSubstitutions?.length) {
    const periodsByFacultyId = new Map<string, { name: string; periods: AdjustmentPeriodStatus[] }>();
    for (const p of periodSubstitutions) {
      const entry = periodsByFacultyId.get(p.substituteFacultyId) ?? { name: p.substituteFacultyName, periods: [] };
      // A co-faculty's own class needs no acceptance.
      entry.periods.push({ date: p.date, timetableSlotId: p.timetableSlotId, status: p.coFaculty ? "ACCEPTED" : "PENDING" });
      periodsByFacultyId.set(p.substituteFacultyId, entry);
    }
    for (const [facultyId, { name, periods }] of periodsByFacultyId) {
      const uid = await resolveLoginUidForFacultyMember(db, collegeId, facultyId);
      if (!uid || uid === facultyId || seenUids.has(uid)) continue; // not provisioned with a login yet - nothing to ask
      seenUids.add(uid);
      // Also named as the point of contact: they are asked once, as for any substitute.
      const asked = handover?.uid === uid ? periods.map((p) => ({ ...p, status: "PENDING" as const })) : periods;
      out.push({ kind: "SUBSTITUTE", assigneeUid: uid, assigneeName: name, assigneeFacultyId: facultyId, periods: asked, status: deriveSubstituteStatus(asked) });
    }
  }
  if (handover && !seenUids.has(handover.uid)) {
    out.push({ kind: "HANDOVER", assigneeUid: handover.uid, assigneeName: handover.name, status: "PENDING" });
  }
  return out;
}

// PENDING while any period is still undecided; ACCEPTED once every period is
// ACCEPTED; DECLINED once every period is settled but at least one is
// DECLINED (that's what still blocks the request - see allAdjustmentsAccepted).
export function deriveSubstituteStatus(periods: AdjustmentPeriodStatus[]): AdjustmentResponseStatus {
  if (periods.some((p) => p.status === "PENDING")) return "PENDING";
  return periods.some((p) => p.status === "DECLINED") ? "DECLINED" : "ACCEPTED";
}

export function allAdjustmentsAccepted(list: AdjustmentRequest[] | undefined): boolean {
  return !list?.length || list.every((a) => a.status === "ACCEPTED");
}

// Adds a fresh set of PENDING periods for one substitute into an existing
// adjustmentRequests list - merged into that person's own existing SUBSTITUTE
// entry if they already have one on this leave (so they still only ever see
// one combined request, never a second one for the same leave), otherwise
// appended as a new entry. Used by PROPOSE_COVERAGE (a HOD/Principal naming a
// new/changed substitute) and REVISE_ADJUSTMENT (a requester re-picking after
// a decline).
export function mergeSubstituteEntry(
  list: AdjustmentRequest[],
  assignee: { uid: string; name: string; facultyId: string },
  newPeriods: AdjustmentPeriodStatus[]
): AdjustmentRequest[] {
  const idx = list.findIndex((a) => a.assigneeUid === assignee.uid && a.kind === "SUBSTITUTE");
  if (idx === -1) {
    return [...list, {
      kind: "SUBSTITUTE", assigneeUid: assignee.uid, assigneeName: assignee.name,
      assigneeFacultyId: assignee.facultyId, periods: newPeriods, status: "PENDING",
    }];
  }
  const existing = list[idx];
  const existingKeys = new Set((existing.periods ?? []).map((p) => `${p.date}|${p.timetableSlotId}`));
  const periods = [...(existing.periods ?? []), ...newPeriods.filter((p) => !existingKeys.has(`${p.date}|${p.timetableSlotId}`))];
  const out = [...list];
  out[idx] = { ...existing, periods, status: deriveSubstituteStatus(periods) };
  return out;
}

/**
 * Takes a set of periods away from every substitute EXCEPT the one they were
 * just reassigned to.
 *
 * Reassigning coverage moved the periods but left the previous assignee's
 * entry untouched, so they stayed PENDING on slots that were no longer theirs:
 * a superseded colleague was still asked to accept 39 periods someone else had
 * taken over, and accepting would have recorded two people covering the same
 * slots. Already-ACCEPTED periods are withdrawn too - the coverage genuinely
 * moved, so a prior acceptance no longer stands.
 *
 * An entry left with no periods is dropped rather than kept empty, since
 * deriveSubstituteStatus reads "no periods" as ACCEPTED and it would linger in
 * the assignee's inbox as a request with nothing in it. HANDOVER entries carry
 * no periods at all and are never touched.
 */
export function withdrawSupersededPeriods(
  list: AdjustmentRequest[],
  keepUid: string,
  periodKeys: Set<string>
): AdjustmentRequest[] {
  const out: AdjustmentRequest[] = [];
  for (const a of list) {
    if (a.kind !== "SUBSTITUTE" || a.assigneeUid === keepUid) {
      out.push(a);
      continue;
    }
    const kept = (a.periods ?? []).filter((p) => !periodKeys.has(`${p.date}|${p.timetableSlotId}`));
    if (kept.length === (a.periods ?? []).length) {
      out.push(a);
      continue;
    }
    if (kept.length === 0) continue;
    out.push({ ...a, periods: kept, status: deriveSubstituteStatus(kept) });
  }
  return out;
}

// Notifies every still-PENDING assignee that they've been asked to
// accept/decline - called once at submission (applications/route.ts POST)
// and again after a requester revises a DECLINED pick.
export async function notifyAdjustmentAssignees(
  db: Firestore,
  collegeId: string,
  req: Pick<LeaveRequest, "employeeName" | "totalDays" | "adjustmentRequests">
): Promise<void> {
  for (const a of req.adjustmentRequests ?? []) {
    if (a.status !== "PENDING") continue;
    const what = a.kind === "SUBSTITUTE" ? "cover their class(es)" : "be their point of contact";
    await notify(
      db, collegeId, a.assigneeUid, "ADJUSTMENT_REQUESTED", "Adjustment Request",
      `${req.employeeName} has asked you to ${what} while they're on leave (${req.totalDays} day(s)). Accept or decline.`,
      "/leave/adjustments"
    );
  }
}

// Tells whoever can actually decide a request that it's now sitting on their
// desk - called right after submission when there's nothing to accept first
// (applications/route.ts POST), and again once every named substitute/
// handover has accepted and the request reaches its real approver
// (adjustment-response/route.ts). Mirrors the HOD-forwarded-"Other" notify
// loop in applications/[id]/route.ts, generalized to every stage a request
// can arrive at.
export async function notifyPendingApprover(
  db: Firestore,
  collegeId: string,
  status: LeaveRequestStatus,
  req: Pick<LeaveRequest, "employeeName" | "totalDays" | "department"> & { fromDate?: unknown; unitRoute?: LeaveRequest["unitRoute"]; approverStages?: LeaveRequest["approverStages"]; approverPost?: LeaveRequest["approverPost"]; forwardTo?: LeaveRequest["forwardTo"]; createdAt?: unknown },
  opts: { title?: string; note?: string } = {},
): Promise<void> {
  const title = opts.title ?? "Leave Request Awaiting Approval";
  const by = decideByText(req.fromDate, req.createdAt);
  const message = `${req.employeeName}'s leave request for ${req.totalDays} day(s) ${req.forwardTo ? `needs you to forward it to the ${req.forwardTo.title}` : "needs your decision"}.${opts.note ? ` ${opts.note}` : ""}${by ? ` It expires if not decided by ${by}.` : ""}`;
  // Several approvers can be waiting on it; each is told.
  const stages = waitingStages({ status, approverStages: req.approverStages });
  // Sent to a post: its holder only. A vacant post falls through to the roles named by the status.
  const holder = req.approverPost ? await postHolder(db, collegeId, req.approverPost.seatId) : null;
  if (holder) {
    await notify(db, collegeId, holder.uid, "LEAVE_PENDING_APPROVAL", title, message, "/principal/leave-approvals");
    return;
  }
  if (stages.includes("HOD") && req.unitRoute?.office) {
    // An office unit's staff member: its head, or the College Office.
    const r = req.unitRoute;
    if (r.office === "COLLEGE_OFFICE") await notifyRole(db, collegeId, "COLLEGE_OFFICE", "LEAVE_PENDING_APPROVAL", title, message, "/unit-approvals");
    else await notify(db, collegeId, r.headUid, "LEAVE_PENDING_APPROVAL", title, message, "/unit-approvals");
  } else if (stages.includes("HOD") && req.unitRoute) {
    // A Functional Unit member: their unit head decides (in the head's own college); the HOD is told for their view only.
    const r = req.unitRoute;
    await notify(db, r.headCollegeId, r.headUid, "LEAVE_PENDING_APPROVAL", title, message, "/functional-units/leave");
    const heads = new Set([...(await getDepartmentHeadUids(db, collegeId, req.department)), ...(await parentHeadUids(db, collegeId, req.department ?? ""))]);
    for (const uid of heads) {
      await notify(db, collegeId, uid, "LEAVE_APPLIED_FUNCTIONAL_UNIT", "Leave Applied (Functional Unit)",
        `${req.employeeName} applied for ${req.totalDays} day(s) of leave. Their unit head (${r.headName}, ${r.approverUnitName}) decides it; you can view it.`, "/hod/leave-approvals");
    }
  } else if (stages.includes("HOD")) {
    const heads = new Set([...(await getDepartmentHeadUids(db, collegeId, req.department)), ...(await parentHeadUids(db, collegeId, req.department ?? ""))]);
    for (const uid of heads) {
      await notify(db, collegeId, uid, "LEAVE_PENDING_APPROVAL", title, message, "/hod/leave-approvals");
    }
  }
  // A Vice Principal request is the Principal's too (senior override).
  if (stages.includes("PRINCIPAL") || stages.includes("VICE_PRINCIPAL")) {
    await notifyRole(db, collegeId, "PRINCIPAL", "LEAVE_PENDING_APPROVAL", title, message, "/principal/leave-approvals");
  }
  if (stages.includes("VICE_PRINCIPAL")) {
    await notifyRole(db, collegeId, "VICE_PRINCIPAL", "LEAVE_PENDING_APPROVAL", title, message, "/principal/leave-approvals");
  }
  if (stages.includes("MANAGEMENT")) {
    await notifyRole(db, collegeId, "MANAGEMENT", "LEAVE_PENDING_APPROVAL", title, message, "/management/leave-approvals");
  }
}
