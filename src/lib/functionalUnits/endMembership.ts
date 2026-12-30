// A person who has left (faculty Resigned / Retired, student Discontinued / Graduated, a record erased) leaves their
// Functional Unit: the same writes as Remove Member / Remove Head, without an actor's permission to check, plus their
// waiting request is withdrawn. Best-effort: the change that made them leave is already saved, so nothing here throws.

import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { locationColleges } from "@/lib/visitorPasses/server";
import type { FunctionalUnit, UnitMember, UnitMemberRequest, UnitMembership } from "@/types/functionalUnit";
import { releaseUnitRoutes } from "./leaveRoute";
import { membersCol, membershipRef, requestsCol, unitsCol } from "./server";

export interface EndedBy { uid: string; name: string }

/**
 * `personKeys`: a faculty member's login uid, or `S_{studentId}`. One read per key, and nothing else for a person who is
 * in no unit. Returns how many were taken out.
 */
export async function endMemberships(
  db: Firestore, collegeId: string, personKeys: readonly string[], by: EndedBy, reason: string,
): Promise<number> {
  const keys = [...new Set(personKeys.filter((k) => !!k && !k.includes("/")))];
  let ended = 0;
  for (let i = 0; i < keys.length; i += 300) {
    let found: string[] = [];
    try {
      const chunk = keys.slice(i, i + 300);
      const snaps = await db.getAll(...chunk.map((k) => membershipRef(db, collegeId, k)));
      found = chunk.filter((_, n) => snaps[n].exists);
    } catch (err) {
      console.error("[functional units] membership lookup", collegeId, err);
    }
    for (const key of found) {
      try {
        await endOne(db, collegeId, key, by, reason);
        ended++;
      } catch (err) {
        console.error("[functional units] membership not ended", collegeId, key, err);
      }
    }
  }
  return ended;
}

async function endOne(db: Firestore, collegeId: string, key: string, by: EndedBy, reason: string) {
  const now = new Date();
  const out = await db.runTransaction(async (tx) => {
    const mRef = membershipRef(db, collegeId, key);
    const m = (await tx.get(mRef)).data() as UnitMembership | undefined;
    if (!m) return null;
    const l = m.locationId;
    const unitIds = [...new Set([m.active?.unitId, m.pending?.unitId].filter((x): x is string => !!x))];
    const unitSnaps = await Promise.all(unitIds.map((id) => tx.get(unitsCol(db, l).doc(id))));
    const memberRef = m.active?.memberId ? membersCol(db, l).doc(m.active.memberId) : null;
    const member = memberRef ? ((await tx.get(memberRef)).data() as UnitMember | undefined) : undefined;
    const requestRef = m.pending ? requestsCol(db, collegeId).doc(m.pending.requestId) : null;
    const request = requestRef ? ((await tx.get(requestRef)).data() as UnitMemberRequest | undefined) : undefined;

    let headlessMainUnit: string | null = null;
    unitSnaps.forEach((snap) => {
      if (!snap.exists) return;
      const unit = snap.data() as FunctionalUnit;
      const patch: Record<string, unknown> = {};
      if (unit.head?.uid === key && unit.head.collegeId === collegeId) {
        patch.head = null;
        if (!unit.parentId) headlessMainUnit = snap.id;
      }
      if (m.pending && unit.pendingHead?.requestId === m.pending.requestId) patch.pendingHead = null;
      if (Object.keys(patch).length > 0) tx.update(snap.ref, { ...patch, updatedAt: now, version: unit.version + 1 });
    });
    if (memberRef && member?.active) tx.update(memberRef, { active: false, removedAt: now, removedBy: by });
    if (requestRef && (request?.status === "PENDING_HOD" || request?.status === "PENDING_PRINCIPAL")) {
      tx.update(requestRef, {
        status: "CANCELLED", updatedAt: now, version: request.version + 1,
        history: [...request.history, { action: "CANCELLED", byUid: by.uid, byName: by.name, byRole: "SYSTEM", at: now }],
      });
    }
    tx.delete(mRef);
    return { locationId: l, headlessMainUnit: headlessMainUnit as string | null, unitId: m.active?.unitId ?? m.pending?.unitId ?? "" };
  });
  if (!out) return;
  await writeAuditLogSafe(db, collegeId, {
    action: "FUNCTIONAL_UNIT_MEMBER_REMOVED", performedBy: by.uid, performedByName: by.name, targetId: key,
    details: { unitId: out.unitId, reason },
  });
  // Waiting leave / permissions go back to the HOD, as when a member or head is removed by hand.
  if (!key.startsWith("S_")) await releaseUnitRoutes(db, { collegeId, uid: key });
  if (out.headlessMainUnit) {
    const colleges = await locationColleges(db, out.locationId);
    await releaseUnitRoutes(db, { locationId: out.locationId, collegeIds: colleges.map((c) => c.id), approverUnitId: out.headlessMainUnit });
  }
}
