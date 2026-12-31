// Functional Units - leave / permission routing for unit members.
//
// A member's request still enters at the HOD tier (status PENDING_HOD, so every place that lists pending leave -
// period coverage, substitutes in force, expiry, availability - works unchanged), but it carries `unitRoute`: the unit
// head decides it, the HOD only views it. Escalation to the Principal (long leave, LOP, "Other") is unchanged.
// Reads on apply: the person's lookup doc (functionalUnitOf) + their unit (+ its main unit) - only for a request that
// would go to the HOD.

import type { Firestore } from "firebase-admin/firestore";
import type { FunctionalUnit, UnitMembership, UnitRoute } from "@/types/functionalUnit";
import { approverUnitFor, headsUnit } from "./rules";
import { unitsCol, type Actor } from "./server";

type Db = Firestore;

/** The unit route of a faculty login's next leave / permission request (null = not in a unit, or nobody to decide it there). */
export async function resolveUnitRoute(db: Db, collegeId: string, uid: string): Promise<UnitRoute | null> {
  if (!uid) return null;
  const m = await db.collection("colleges").doc(collegeId).collection("functionalUnitOf").doc(uid).get();
  const active = (m.data() as UnitMembership | undefined)?.active;
  const locationId = (m.data() as UnitMembership | undefined)?.locationId;
  if (!active || !locationId) return null;
  const units = unitsCol(db, locationId);
  const [u, p] = await Promise.all([
    units.doc(active.unitId).get(),
    active.parentId ? units.doc(active.parentId).get() : Promise.resolve(null),
  ]);
  if (!u.exists) return null;
  const unit = { ...(u.data() as Omit<FunctionalUnit, "id">), id: u.id };
  const parent = p?.exists ? { ...(p.data() as Omit<FunctionalUnit, "id">), id: p.id } : null;
  const approver = approverUnitFor({ uid, collegeId }, active.role, unit, parent);
  if (!approver?.head) return null;
  return {
    locationId, unitId: unit.id, unitName: unit.name,
    approverUnitId: approver.id, approverUnitName: approver.name,
    headUid: approver.head.uid, headCollegeId: approver.head.collegeId, headName: approver.head.name,
  };
}

/**
 * The unit route for a new request, looked up FIRST - before the HOD question: a unit member whose own department has no
 * HOD (an office's staff: Exam Cell, Library ...) still goes to the HOD tier, decided by their unit head. `hasHod` is
 * true whenever a unit head decides; otherwise the department's own answer. One lookup read (+ the unit) per request.
 */
export async function unitFirst(db: Db, collegeId: string, uid: string, department: string | null | undefined): Promise<{ unitRoute: UnitRoute | null; hasHod: boolean }> {
  const { departmentHasHod } = await import("@/lib/attendance/officeUnitsServer");
  const [unitRoute, hasHod] = await Promise.all([resolveUnitRoute(db, collegeId, uid).catch(() => null), departmentHasHod(db, collegeId, department)]);
  return { unitRoute, hasHod: !!unitRoute || hasHod };
}

/**
 * May this login decide a request with this unit route? The head of the approving unit NOW (live from the unit doc,
 * so a head change hands over the waiting requests), or - for a sub-unit - the main unit's head.
 */
export async function canDecideUnitRoute(db: Db, actor: Actor, route: UnitRoute): Promise<boolean> {
  if (actor.kind !== "STAFF" || actor.locationId !== route.locationId) return false;
  const units = unitsCol(db, route.locationId);
  const u = await units.doc(route.approverUnitId).get();
  if (!u.exists) return false;
  const unit = { ...(u.data() as Omit<FunctionalUnit, "id">), id: u.id };
  const parent = unit.parentId ? await units.doc(unit.parentId).get().then((d) => (d.exists ? { ...(d.data() as Omit<FunctionalUnit, "id">), id: d.id } : null)) : null;
  return unit.active && headsUnit(actor, unit, parent);
}

/** The HOD-tier refusal, worded for the HOD. */
export const withUnitHeadMessage = (r: UnitRoute) =>
  `This request is with the unit head of ${r.approverUnitName} (${r.headName}). You can view it but not decide it.`;

const LEAVE_OPEN = ["PENDING_ACCEPTANCE", "PENDING_HOD"];

/**
 * Hands a person's waiting leave / permission requests back to their HOD (they left the unit), or every waiting request
 * routed to a unit that now has nobody to decide it (a main unit lost its head). Only `unitRoute` is removed; the HOD
 * of a PENDING_HOD request is told it is now theirs. Best effort: a failure here leaves the requests with the unit.
 */
export async function releaseUnitRoutes(
  db: Db,
  target: { collegeId: string; uid: string } | { locationId: string; collegeIds: string[]; approverUnitId: string },
): Promise<number> {
  const { FieldValue } = await import("firebase-admin/firestore");
  const { notifyPendingApprover } = await import("@/lib/leave/adjustmentRequests");
  const { notifyPermissionRequested } = await import("@/lib/leave/permissionNotify");
  const { departmentHasHod } = await import("@/lib/attendance/officeUnitsServer");
  const { escalatePastHod } = await import("@/lib/leave/approvalRouting");
  const hodSeen = new Map<string, Promise<boolean>>();
  const hasHodCached = (c: string, dept: string | undefined) => {
    const k = `${c}|${dept ?? ""}`;
    if (!hodSeen.has(k)) hodSeen.set(k, departmentHasHod(db, c, dept).catch(() => true));
    return hodSeen.get(k)!;
  };
  const colleges = "uid" in target ? [target.collegeId] : target.collegeIds;
  let released = 0;
  for (const c of colleges) {
    const col = (name: string) => db.collection("colleges").doc(c).collection(name);
    const q = (name: string) => ("uid" in target ? col(name).where("uid", "==", target.uid) : col(name).where("unitRoute.approverUnitId", "==", target.approverUnitId)).get();
    const [leaves, perms] = await Promise.all([q("leaveRequests"), q("permissionRequests")]);
    for (const d of leaves.docs) {
      const r = d.data() as import("@/types/leave").LeaveRequest;
      if (!r.unitRoute || !LEAVE_OPEN.includes(r.status)) continue;
      // No HOD above their department (an office's staff): the HOD's part goes to the Principal instead.
      const toPrincipal = !(await hasHodCached(c, r.department));
      const stages = r.approverStages ? escalatePastHod(r.approverStages) : null;
      const accepting = r.status === "PENDING_ACCEPTANCE";
      await d.ref.update({
        unitRoute: FieldValue.delete(), updatedAt: new Date(),
        ...(toPrincipal ? {
          ...(accepting ? (r.postAcceptanceStatus === "PENDING_HOD" ? { postAcceptanceStatus: "PENDING_PRINCIPAL" } : {}) : { status: "PENDING_PRINCIPAL" }),
          ...(stages ? { approverStages: stages.length > 1 ? stages : FieldValue.delete() } : {}),
        } : {}),
      });
      released++;
      if (r.status === "PENDING_HOD") await notifyPendingApprover(db, c, toPrincipal ? "PENDING_PRINCIPAL" : "PENDING_HOD", { ...r, unitRoute: undefined }).catch(() => undefined);
    }
    for (const d of perms.docs) {
      const r = d.data() as import("@/types/permission").PermissionRequest;
      if (!r.unitRoute || r.status !== "PENDING_HOD") continue;
      const toPrincipal = !(await hasHodCached(c, r.department));
      const stages = r.approverStages ? escalatePastHod(r.approverStages) : ["PRINCIPAL" as const];
      const patch = toPrincipal
        ? { status: "PENDING_PRINCIPAL" as const, approverStage: stages[0], approverStages: stages.length > 1 ? stages : FieldValue.delete(), chain: [stages[0]], stageIndex: 0, pendingKey: `${stages[0]}|*` }
        : {};
      await d.ref.update({ unitRoute: FieldValue.delete(), updatedAt: new Date(), ...patch });
      released++;
      await notifyPermissionRequested(db, c, { ...r, id: d.id, unitRoute: undefined, ...(toPrincipal ? { status: "PENDING_PRINCIPAL" as const, approverStages: stages } : {}) }).catch(() => undefined);
    }
  }
  return released;
}
