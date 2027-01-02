// Office units - the leave and permission inbox of whoever decides for a unit (its head, or the College Office), and
// their decisions. Same decision rules as the HOD's (lib/leave/hodStageDecision.ts).

import type { Firestore } from "firebase-admin/firestore";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { LEAVE_EXPIRED_MESSAGE, expireLeaveRequests, isExpiredPending } from "@/lib/leave/expiry";
import { decideHodStageLeave } from "@/lib/leave/hodStageDecision";
import { LeaveStateConflictError } from "@/lib/leave/decisionTx";
import { notifyPermissionDecision } from "@/lib/leave/permissionNotify";
import { excuseLateCheckInByPermission } from "@/lib/attendance/shortPermissionLate";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import type { LeaveRequest } from "@/types/leave";
import type { PermissionRequest } from "@/types/permission";
import { officeApproverUnitId } from "./config";
import { decidingOfficeUnits } from "./server";

type Db = Firestore;
export interface Decider { uid: string; name: string; collegeId: string }
export type Result = { status: number; body: Record<string, unknown> };

const day = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : null);
const fail = (status: number, error: string): Result => ({ status, body: { error } });

async function waitingDocs(db: Db, collegeId: string, collection: string, units: string[]) {
  const ids = units.map(officeApproverUnitId);
  const out: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await db.collection("colleges").doc(collegeId).collection(collection).where("unitRoute.approverUnitId", "in", ids.slice(i, i + 30)).get();
    out.push(...snap.docs.filter((d) => d.get("status") === "PENDING_HOD"));
  }
  return out;
}

export async function officeInbox(db: Db, me: Decider, units: string[]) {
  if (units.length === 0) return { leaves: [], permissions: [] };
  const [l, p] = await Promise.all([waitingDocs(db, me.collegeId, "leaveRequests", units), waitingDocs(db, me.collegeId, "permissionRequests", units)]);
  const leaves = l.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
    .filter((r) => r.uid !== me.uid && !isExpiredPending(r))
    .map((r) => ({
      id: r.id, employeeName: r.employeeName, unit: r.unitRoute!.unitName, leaveTypeCode: r.leaveTypeCode ?? null, isOtherRequest: !!r.isOtherRequest,
      ...(r.forwardTo ? { forwardToTitle: r.forwardTo.title } : {}),
      fromDate: day(r.fromDate), toDate: day(r.toDate), totalDays: r.totalDays, reason: r.reason ?? "",
    }));
  const permissions = p.map((d) => ({ id: d.id, ...d.data() }) as PermissionRequest)
    .filter((r) => r.uid !== me.uid)
    .map((r) => ({ id: r.id, employeeName: r.employeeName, unit: r.unitRoute!.unitName, date: r.date, fromTime: r.fromTime, toTime: r.toTime, reason: r.reason }));
  return { leaves, permissions };
}

export async function decideOfficeRequest(
  db: Db, me: Decider, input: { kind?: unknown; id?: unknown; action?: unknown; remarks?: unknown; isPaidLeave?: unknown },
): Promise<Result> {
  const { id } = input;
  if (input.action !== "APPROVE" && input.action !== "REJECT") return fail(400, "Select Approve or Reject.");
  if ((input.kind !== "LEAVE" && input.kind !== "PERMISSION") || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    return fail(404, "Request not found. It may have been deleted.");
  }
  const approve = input.action === "APPROVE";
  const remarks = typeof input.remarks === "string" ? input.remarks.trim().slice(0, 500) : "";
  if (!approve && !remarks) return fail(400, "Enter a reason to reject.");

  const ref = input.kind === "LEAVE"
    ? REQUESTS_COL(me.collegeId, db).doc(id)
    : db.collection("colleges").doc(me.collegeId).collection("permissionRequests").doc(id);
  const snap = await ref.get();
  if (!snap.exists) return fail(404, "Request not found. It may have been deleted.");
  const data = { id: snap.id, ...snap.data() } as LeaveRequest | PermissionRequest;
  const route = data.unitRoute;
  const { all } = await decidingOfficeUnits(db, me.collegeId, me.uid);
  if (!route?.office || !all.some((u) => officeApproverUnitId(u) === route.approverUnitId)) return fail(403, "You do not have access to this request.");
  if (data.uid === me.uid) return fail(403, "You can't decide your own request.");
  if (data.status !== "PENDING_HOD") return fail(409, "This request is no longer waiting for you.");
  const label = route.office === "COLLEGE_OFFICE" ? "College Office" : route.office === "PERSON" ? "Leave Approver" : "Unit Head";
  const name = `${me.name} (${label}, ${route.approverUnitName})`;

  if (input.kind === "LEAVE") {
    const req = data as LeaveRequest;
    if (isExpiredPending(req)) {
      await expireLeaveRequests(db, me.collegeId, [req]);
      return fail(409, LEAVE_EXPIRED_MESSAGE);
    }
    const who = route.office === "COLLEGE_OFFICE" ? `the College Office (${me.name})` : `your ${route.office === "PERSON" ? "leave approver" : "unit head"} (${me.name})`;
    try {
      return await decideHodStageLeave({
        db, collegeId: me.collegeId, id, req, action: input.action, remarks: remarks || undefined, isPaidLeave: input.isPaidLeave,
        decider: {
          uid: me.uid, name, toRequester: who, toPrincipal: who.replace("your ", "their "),
          unit: { unitId: route.approverUnitId, unitName: route.approverUnitName },
        },
      });
    } catch (err) {
      if (err instanceof LeaveStateConflictError) return fail(409, err.message);
      throw err;
    }
  }

  const req = data as PermissionRequest & { id: string };
  const done = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (fresh.get("status") !== "PENDING_HOD") return false;
    const now = new Date();
    tx.update(ref, {
      status: approve ? "APPROVED" : "REJECTED", pendingKey: null, decidedByUid: me.uid, decidedByName: name, decidedAt: now,
      ...(remarks ? { decisionNote: remarks } : {}), updatedAt: now,
    });
    return true;
  });
  if (!done) return fail(409, "This request is no longer waiting for you.");
  if (approve) await excuseLateCheckInByPermission(db, me.collegeId, req.uid, req.date).catch((e) => console.error("[office-units permission] late excuse failed:", e));
  await writeAuditLogSafe(db, me.collegeId, { action: approve ? "PERMISSION_APPROVED" : "PERMISSION_REJECTED", performedBy: me.uid, performedByName: name, targetId: id, details: { unit: route.approverUnitName } });
  await notifyPermissionDecision(db, me.collegeId, { ...req, decisionNote: remarks || undefined }, approve, name).catch((e) => console.error("[office-units permission] notify failed:", e));
  return { status: 200, body: { ok: true } };
}
