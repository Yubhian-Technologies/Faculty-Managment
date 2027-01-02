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
 * A released request at the HOD tier whose owner has no HOD (supporting staff outside an academic department) goes to
 * the Principal instead, so it is never left with nobody to decide it.
 */
const pastHod = (stages: string[] | undefined) =>
  stages && stages.length > 1 ? [...new Set(stages.map((s) => (s === "HOD" ? "PRINCIPAL" : s)))] : null;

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
  const { departmentHasHod } = await import("@/lib/attendance/officeUnitsServer");
  const { notifyPendingApprover } = await import("@/lib/leave/adjustmentRequests");
  const { notifyPermissionRequested } = await import("@/lib/leave/permissionNotify");
  const colleges = "uid" in target ? [target.collegeId] : target.collegeIds;
  let released = 0;
  for (const c of colleges) {
    const col = (name: string) => db.collection("colleges").doc(c).collection(name);
    const q = (name: string) => ("uid" in target ? col(name).where("uid", "==", target.uid) : col(name).where("unitRoute.approverUnitId", "==", target.approverUnitId)).get();
    const [leaves, perms] = await Promise.all([q("leaveRequests"), q("permissionRequests")]);
    for (const d of leaves.docs) {
      const r = d.data() as import("@/types/leave").LeaveRequest;
      if (!r.unitRoute || r.unitRoute.office || !LEAVE_OPEN.includes(r.status)) continue;
      const atHod = r.status === "PENDING_HOD" || r.postAcceptanceStatus === "PENDING_HOD";
      // A two-step request whose forwarder is gone goes straight to its approver.
      const on = atHod && r.forwardTo && !(await departmentHasHod(db, c, r.department)) ? r.forwardTo : null;
      if (on) {
        const { approverStageToStatus } = await import("@/lib/leave/approvalRouting");
        const next = approverStageToStatus(on.stage);
        await d.ref.update({
          unitRoute: FieldValue.delete(), forwardTo: FieldValue.delete(), approverPost: on.approverPost ?? FieldValue.delete(), updatedAt: new Date(),
          ...(r.status === "PENDING_HOD" ? { status: next } : { postAcceptanceStatus: next }),
        });
        released++;
        if (r.status === "PENDING_HOD") await notifyPendingApprover(db, c, next, { ...r, unitRoute: undefined, forwardTo: undefined, approverPost: on.approverPost }).catch(() => undefined);
        continue;
      }
      const noHod = atHod && !(await departmentHasHod(db, c, r.department));
      const stages = noHod ? pastHod(r.approverStages) : null;
      await d.ref.update({
        unitRoute: FieldValue.delete(), updatedAt: new Date(),
        ...(noHod ? (r.status === "PENDING_HOD" ? { status: "PENDING_PRINCIPAL" } : { postAcceptanceStatus: "PENDING_PRINCIPAL" }) : {}),
        ...(noHod && r.approverStages ? { approverStages: stages && stages.length > 1 ? stages : FieldValue.delete() } : {}),
      });
      released++;
      if (r.status === "PENDING_HOD") {
        const next = noHod ? "PENDING_PRINCIPAL" : "PENDING_HOD";
        await notifyPendingApprover(db, c, next, { ...r, unitRoute: undefined, ...(noHod ? { approverStages: (stages ?? undefined) as typeof r.approverStages } : {}) }).catch(() => undefined);
      }
    }
    for (const d of perms.docs) {
      const r = d.data() as import("@/types/permission").PermissionRequest;
      if (!r.unitRoute || r.unitRoute.office || r.status !== "PENDING_HOD") continue;
      const noHod = !(await departmentHasHod(db, c, r.department));
      const moved = noHod ? { status: "PENDING_PRINCIPAL" as const, approverStage: "PRINCIPAL" as const, approverStages: undefined } : {};
      await d.ref.update({
        unitRoute: FieldValue.delete(), updatedAt: new Date(),
        ...(noHod ? { status: "PENDING_PRINCIPAL", approverStage: "PRINCIPAL", approverStages: FieldValue.delete(), chain: ["PRINCIPAL"], stageIndex: 0, pendingKey: "PRINCIPAL|*" } : {}),
      });
      released++;
      await notifyPermissionRequested(db, c, { ...r, ...moved, id: d.id, unitRoute: undefined }).catch(() => undefined);
    }
  }
  return released;
}
