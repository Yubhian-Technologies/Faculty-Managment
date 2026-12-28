// HOD-enabled "Other" leave. With the college's switch on, a person can apply for an "Other" leave only under a grant:
// the HOD (own department) or the Principal / VP (anyone) enables one leave type for them. The person chooses the dates when applying.
// The category stays off the request (lib/leave/otherCategories.ts); the request carries `otherGrantId`.
// Whether a grant is used is read from the requests themselves, so a rejection / cancellation frees it on its own.

import type { Firestore } from "firebase-admin/firestore";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { resolveEmployeeIdentity, resolveStaffGender } from "@/lib/leave/identity";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { yearsOfService } from "@/lib/leave/dayCounter";
import { isExpiredPending } from "@/lib/leave/expiry";
import { istDateKey } from "@/lib/attendance/istTime";
import { usesGrant } from "@/lib/leave/otherGrantRules";
import type { LeaveRequest, OtherLeaveCategory, OtherLeaveGrant } from "@/types/leave";

export const OTHER_GRANTS_COL = (collegeId: string, db: Firestore) =>
  db.collection("colleges").doc(collegeId).collection("otherLeaveGrants");

// Switch, per college (Super Admin > Colleges > <college> > Features). OFF by default: plain "Other" stays as it was.
export const otherGrantsSettingRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("otherLeaveGrants");

const TTL_MS = 60_000;
const cache = new WeakMap<Firestore, Map<string, { at: number; on: boolean }>>();

export async function otherGrantsOn(db: Firestore, collegeId: string): Promise<boolean> {
  let byCollege = cache.get(db);
  if (!byCollege) cache.set(db, (byCollege = new Map()));
  const hit = byCollege.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  const on = (await otherGrantsSettingRef(db, collegeId).get()).data()?.enabled === true;
  byCollege.set(collegeId, { at: Date.now(), on });
  return on;
}

export function expireOtherGrantsSwitch(db: Firestore, collegeId: string): void {
  cache.get(db)?.delete(collegeId);
}

/** May this caller enable a leave type for that person? (HOD: own department, never self; VP: never self.) */
export async function canGrantFor(db: Firestore, collegeId: string, caller: { uid: string; role: string }, targetUid: string): Promise<boolean> {
  if (caller.role === "PRINCIPAL") return true;
  if (targetUid === caller.uid) return false;
  if (caller.role === "VICE_PRINCIPAL") return true;
  if (caller.role !== "HOD") return false;
  const [depts, target] = await Promise.all([
    resolveHodDepartments(db, collegeId, caller.uid),
    resolveEmployeeIdentity(db, collegeId, targetUid),
  ]);
  return !!target?.department && depts.includes(target.department);
}

/** Maternity: female staff with at least 1 completed year of service (same rule as the Principal's approval). */
export async function maternityRefusal(db: Firestore, collegeId: string, uid: string): Promise<string | null> {
  if ((await resolveStaffGender(db, collegeId, uid)) !== "Female") return "Maternity leave applies to female staff only.";
  const identity = await resolveEmployeeIdentity(db, collegeId, uid);
  const years = identity ? yearsOfService(identity.dateOfJoining, new Date()) : 0;
  return years < 1 ? "Maternity leave requires at least 1 completed year of service." : null;
}

/** Grant id -> the live request using it. */
export async function grantUses(db: Firestore, collegeId: string, grantIds: string[]): Promise<Map<string, string>> {
  const uses = new Map<string, string>();
  const today = istDateKey();
  for (let i = 0; i < grantIds.length; i += 30) {
    const snap = await REQUESTS_COL(collegeId, db).where("otherGrantId", "in", grantIds.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const r = d.data() as LeaveRequest;
      if (r.otherGrantId && usesGrant(r.status) && !isExpiredPending(r, today)) uses.set(r.otherGrantId, d.id);
    }
  }
  return uses;
}

export async function loadGrant(db: Firestore, collegeId: string, grantId: string): Promise<OtherLeaveGrant | null> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(grantId)) return null;
  const snap = await OTHER_GRANTS_COL(collegeId, db).doc(grantId).get();
  return snap.exists ? ({ ...(snap.data() as OtherLeaveGrant), id: snap.id }) : null;
}

export async function grantsOfPerson(db: Firestore, collegeId: string, uid: string): Promise<OtherLeaveGrant[]> {
  const snap = await OTHER_GRANTS_COL(collegeId, db).where("uid", "==", uid).get();
  return snap.docs.map((d) => ({ ...(d.data() as OtherLeaveGrant), id: d.id }));
}

/** The leave type of each grant request, for the approver's queue: request id -> category. */
export async function grantCategories(db: Firestore, collegeId: string, requests: LeaveRequest[]): Promise<Map<string, OtherLeaveCategory>> {
  const withGrant = requests.filter((r) => r.otherGrantId);
  const out = new Map<string, OtherLeaveCategory>();
  if (!withGrant.length) return out;
  const snaps = await db.getAll(...withGrant.map((r) => OTHER_GRANTS_COL(collegeId, db).doc(r.otherGrantId!)));
  const byGrant = new Map(snaps.filter((s) => s.exists).map((s) => [s.id, (s.data() as OtherLeaveGrant).category]));
  for (const r of withGrant) {
    const category = byGrant.get(r.otherGrantId!);
    if (category) out.set(r.id, category);
  }
  return out;
}
