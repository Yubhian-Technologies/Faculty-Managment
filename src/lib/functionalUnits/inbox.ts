// Functional Units - the unit head's leave and permission inbox, and their decisions. The requests live in each
// member's OWN college (leaveRequests / permissionRequests with `unitRoute`); one single-field query per campus college
// (`unitRoute.approverUnitId in [...]`, no composite index), the rest narrowed in memory.

import { excuseLateCheckInByPermission } from "@/lib/attendance/shortPermissionLate";
import type { Firestore } from "firebase-admin/firestore";
import { attachCardDetails, attachRequesterContact } from "@/lib/leave/approvalCard";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { LeaveStateConflictError } from "@/lib/leave/decisionTx";
import { LEAVE_EXPIRED_MESSAGE, expireLeaveRequests, isExpiredPending } from "@/lib/leave/expiry";
import { decideHodStageLeave } from "@/lib/leave/hodStageDecision";
import { notifyPermissionDecision } from "@/lib/leave/permissionNotify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { locationColleges } from "@/lib/visitorPasses/server";
import { PENDING_PERMISSION_STATUSES, type PermissionRequest } from "@/types/permission";
import type { LeaveRequest } from "@/types/leave";
import { UnitError } from "./rules";
import { canDecideUnitRoute } from "./leaveRoute";
import { listUnits, type Actor } from "./server";

type Db = Firestore;

/** The units whose routed requests this head sees: the ones they head and (a main head) their sub-units. */
export async function decidingUnitIds(db: Db, actor: Actor, unitId: string | null): Promise<string[]> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const units = (await listUnits(db, actor)).filter((u) => u.active);
  const picked = unitId ? units.filter((u) => u.id === unitId || u.parentId === unitId) : units;
  if (unitId && picked.length === 0) throw new UnitError("You do not have access to this unit.", 403, "FORBIDDEN");
  return picked.map((u) => u.id);
}

const chunks = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export async function routed<T>(db: Db, actor: Actor, collection: string, unitIds: string[]): Promise<(T & { id: string; collegeId: string; collegeName: string })[]> {
  if (unitIds.length === 0) return [];
  const colleges = await locationColleges(db, actor.locationId);
  const perCollege = await Promise.all(colleges.map(async (c) => {
    const snaps = await Promise.all(chunks(unitIds, 30).map((ids) =>
      db.collection("colleges").doc(c.id).collection(collection).where("unitRoute.approverUnitId", "in", ids).get()));
    return snaps.flatMap((s) => s.docs.map((d) => ({ ...(d.data() as T), id: d.id, collegeId: c.id, collegeName: c.name })));
  }));
  return perCollege.flat();
}

const DECIDED_DAYS = 60;
const recent = (v: unknown, days: number) => {
  const t = v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().getTime()
    : v instanceof Date ? v.getTime() : 0;
  return t >= Date.now() - days * 86_400_000;
};
const iso = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null);

export interface UnitLeaveRow {
  id: string; collegeId: string; collegeName: string; uid: string; employeeName: string; department: string;
  leaveTypeCode: string | null; isOtherRequest: boolean; forwardToTitle?: string; fromDate: string | null; toDate: string | null; totalDays: number;
  isHalfDay: boolean; halfDaySession?: string; firstDayHalf?: string; lastDayHalf?: string; reason: string; status: string;
  unitName: string; approverUnitName: string; createdAt: string | null; canDecide: boolean;
  decision?: { action: string; byName: string; at: string | null; remarks?: string };
  cover: { kind: string; assigneeName: string; status: string }[];
  // The request card's details (lib/leave/approvalCard.ts).
  requesterDesignation?: string; requesterMobileNo?: string; leaveBalance?: LeaveRequest["leaveBalance"]; classesNotArranged?: number;
  isLongLeave?: boolean; handoverToName?: string;
  periodSubstitutions?: LeaveRequest["periodSubstitutions"]; pendingPeriodSubstitutions?: LeaveRequest["pendingPeriodSubstitutions"];
}

/** Waiting (PENDING_HOD), waiting on substitutes to accept (PENDING_ACCEPTANCE), and decided in the last 60 days. */
export async function unitLeaveInbox(db: Db, actor: Actor, unitId: string | null): Promise<UnitLeaveRow[]> {
  const ids = await decidingUnitIds(db, actor, unitId);
  const rows = await routed<LeaveRequest>(db, actor, "leaveRequests", ids);
  const listed = rows.filter((r) => {
    const waiting = r.status === "PENDING_HOD" && !isExpiredPending(r);
    if (!waiting && r.status !== "PENDING_ACCEPTANCE" && !recent(r.updatedAt, DECIDED_DAYS)) return false;
    return r.status !== "PENDING_HOD" || waiting;
  });
  const out: UnitLeaveRow[] = [];
  for (const r of await perCollege(listed, (collegeId, list) => attachCardDetails(db, collegeId, list))) {
    const waiting = r.status === "PENDING_HOD" && !isExpiredPending(r);
    const route = r.unitRoute!;
    const d = r.hodAction?.byUnitHead ? r.hodAction : null;
    out.push({
      id: r.id, collegeId: r.collegeId, collegeName: r.collegeName, uid: r.uid, employeeName: r.employeeName, department: r.department ?? "",
      leaveTypeCode: r.leaveTypeCode ?? null, isOtherRequest: !!r.isOtherRequest, ...(r.forwardTo ? { forwardToTitle: r.forwardTo.title } : {}), fromDate: iso(r.fromDate), toDate: iso(r.toDate), totalDays: r.totalDays,
      isHalfDay: !!r.isHalfDay, ...(r.halfDaySession ? { halfDaySession: r.halfDaySession } : {}),
      ...(r.firstDayHalf ? { firstDayHalf: r.firstDayHalf } : {}), ...(r.lastDayHalf ? { lastDayHalf: r.lastDayHalf } : {}),
      reason: r.reason ?? "", status: r.status, unitName: route.unitName, approverUnitName: route.approverUnitName, createdAt: iso(r.createdAt),
      canDecide: waiting && r.uid !== actor.uid,
      requesterDesignation: r.requesterDesignation, requesterMobileNo: r.requesterMobileNo, leaveBalance: r.leaveBalance,
      classesNotArranged: r.classesNotArranged, isLongLeave: r.isLongLeave, handoverToName: r.handoverToName,
      periodSubstitutions: r.periodSubstitutions, pendingPeriodSubstitutions: r.pendingPeriodSubstitutions,
      ...(d ? { decision: { action: d.action, byName: d.byName, at: iso(d.at), ...(d.remarks ? { remarks: d.remarks } : {}) } } : {}),
      cover: (r.adjustmentRequests ?? []).map((a) => ({ kind: a.kind === "HANDOVER" ? "Handover" : "Substitute", assigneeName: a.assigneeName ?? "", status: a.status ?? "PENDING" })),
    });
  }
  return out.sort((a, b) => (a.canDecide === b.canDecide ? String(a.fromDate).localeCompare(String(b.fromDate)) : a.canDecide ? -1 : 1));
}

/** The unit head's decision on a member's leave at the HOD tier: same rules as the HOD (lib/leave/hodStageDecision.ts). */
export async function decideUnitLeave(
  db: Db, actor: Actor, collegeId: string, id: string, body: { action?: unknown; remarks?: unknown; isPaidLeave?: unknown },
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  if (body.action !== "APPROVE" && body.action !== "REJECT") throw new UnitError("Choose Approve or Reject.");
  const remarks = typeof body.remarks === "string" ? body.remarks.trim().slice(0, 500) : "";
  if (!(await locationColleges(db, actor.locationId)).some((c) => c.id === collegeId)) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  const snap = await REQUESTS_COL(collegeId, db).doc(id).get();
  if (!snap.exists) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  const req = { id: snap.id, ...snap.data() } as LeaveRequest;
  if (!req.unitRoute || !(await canDecideUnitRoute(db, actor, req.unitRoute))) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  if (req.uid === actor.uid) throw new UnitError("Your own leave can't be decided by you.", 403, "FORBIDDEN");
  if (isExpiredPending(req) || req.status === "EXPIRED") {
    if (req.status !== "EXPIRED") await expireLeaveRequests(db, collegeId, [req]);
    throw new UnitError(LEAVE_EXPIRED_MESSAGE, 409, "EXPIRED");
  }
  if (req.status !== "PENDING_HOD") throw new UnitError("This request is no longer waiting for you.", 409, "DECIDED");
  const unit = { unitId: req.unitRoute.approverUnitId, unitName: req.unitRoute.approverUnitName };
  try {
    return await decideHodStageLeave({
      db, collegeId, id, req, action: body.action, remarks: remarks || undefined, isPaidLeave: body.isPaidLeave,
      decider: {
        uid: actor.uid, name: `${actor.name} (Unit Head, ${unit.unitName})`,
        toRequester: `your unit head (${actor.name}, ${unit.unitName})`, toPrincipal: `their unit head (${actor.name}, ${unit.unitName})`, unit,
      },
    });
  } catch (err) {
    if (err instanceof LeaveStateConflictError) throw new UnitError(err.message, 409, "CONFLICT");
    throw err;
  }
}

// ---------- short permissions ----------

export interface UnitPermissionRow {
  id: string; collegeId: string; collegeName: string; uid: string; employeeName: string; department: string;
  date: string; fromTime: string; toTime: string; minutes: number; reason: string; status: string;
  unitName: string; approverUnitName: string; canDecide: boolean; decidedByName?: string; decisionNote?: string;
  requesterDesignation?: string; requesterMobileNo?: string;
}

/** Runs a per-college lookup over rows from several colleges, keeping their order. */
async function perCollege<T extends { collegeId: string }, R>(rows: T[], add: (collegeId: string, list: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = new Array(rows.length);
  await Promise.all([...new Set(rows.map((r) => r.collegeId))].map(async (collegeId) => {
    const at = rows.flatMap((r, i) => (r.collegeId === collegeId ? [i] : []));
    const added = await add(collegeId, at.map((i) => rows[i]));
    at.forEach((i, n) => { out[i] = added[n]; });
  }));
  return out;
}

export async function unitPermissionInbox(db: Db, actor: Actor, unitId: string | null): Promise<UnitPermissionRow[]> {
  const ids = await decidingUnitIds(db, actor, unitId);
  const rows = await routed<PermissionRequest>(db, actor, "permissionRequests", ids);
  const listed = rows.filter((r) => r.status === "PENDING_HOD" || (!PENDING_PERMISSION_STATUSES.includes(r.status) && recent(r.updatedAt, DECIDED_DAYS)));
  return (await perCollege(listed, (collegeId, list) => attachRequesterContact(db, collegeId, list)))
    .map((r) => ({
      requesterDesignation: r.requesterDesignation, requesterMobileNo: r.requesterMobileNo,
      id: r.id, collegeId: r.collegeId, collegeName: r.collegeName, uid: r.uid, employeeName: r.employeeName, department: r.department ?? "",
      date: r.date, fromTime: r.fromTime, toTime: r.toTime, minutes: r.minutes, reason: r.reason, status: r.status,
      unitName: r.unitRoute!.unitName, approverUnitName: r.unitRoute!.approverUnitName,
      canDecide: r.status === "PENDING_HOD" && r.uid !== actor.uid,
      ...(r.decidedByName ? { decidedByName: r.decidedByName } : {}), ...(r.decisionNote ? { decisionNote: r.decisionNote } : {}),
    }))
    .sort((a, b) => (a.canDecide === b.canDecide ? `${b.date}${b.fromTime}`.localeCompare(`${a.date}${a.fromTime}`) : a.canDecide ? -1 : 1));
}

export async function decideUnitPermission(
  db: Db, actor: Actor, collegeId: string, id: string, body: { action?: unknown; note?: unknown },
): Promise<void> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const approve = body.action === "APPROVE";
  if (!approve && body.action !== "REJECT") throw new UnitError("Choose Approve or Reject.");
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  if (!approve && !note) throw new UnitError("Enter a reason to reject.");
  if (!(await locationColleges(db, actor.locationId)).some((c) => c.id === collegeId) || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  }
  const ref = db.collection("colleges").doc(collegeId).collection("permissionRequests").doc(id);
  const first = await ref.get();
  if (!first.exists) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  const route = (first.data() as PermissionRequest).unitRoute;
  if (!route || !(await canDecideUnitRoute(db, actor, route))) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  const deciderName = `${actor.name} (Unit Head, ${route.approverUnitName})`;
  const req = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = { id, ...snap.data() } as PermissionRequest & { id: string };
    if (r.status !== "PENDING_HOD") throw new UnitError("This request is no longer waiting for you.", 409, "DECIDED");
    if (r.uid === actor.uid) throw new UnitError("Your own permission can't be decided by you.", 403, "FORBIDDEN");
    const now = new Date();
    tx.update(ref, {
      status: approve ? "APPROVED" : "REJECTED", pendingKey: null, decidedByUid: actor.uid, decidedByName: deciderName, decidedAt: now,
      ...(note ? { decisionNote: note } : {}), updatedAt: now,
    });
    return r;
  });
  if (approve) {
    try {
      await excuseLateCheckInByPermission(db, collegeId, req.uid, req.date);
    } catch (e) {
      console.error("[functional-units permission decide] late excuse failed:", e);
    }
  }
  await writeAuditLogSafe(db, collegeId, { action: approve ? "PERMISSION_APPROVED" : "PERMISSION_REJECTED", performedBy: actor.uid, performedByName: deciderName, targetId: id, details: { unitHead: route.approverUnitName } });
  try {
    await notifyPermissionDecision(db, collegeId, { ...req, decisionNote: note || undefined }, approve, deciderName);
  } catch (e) {
    console.error("[functional-units permission decide] notify failed:", e);
  }
}
