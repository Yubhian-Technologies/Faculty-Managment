import type { Firestore } from "firebase-admin/firestore";
import { ACTIVE_BUDGET_OFFICE_UNITS, type BudgetOfficeUnitConfig } from "@/lib/budget/budgetUnits";
import { resolveHodDepartments, resolveUserProfile } from "@/lib/budget/departmentScope";
import { orderHeldRoles } from "@/lib/roles/seatRoles";
import { normalizeBudgetRequest, type BudgetCycle, type BudgetRequest } from "@/types";

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

/**
 * Finds the newest APPROVED budget cycle for a college without requiring a
 * Firestore composite index on (status, createdAt).
 */
async function getApprovedCycles(db: Firestore, collegeId: string): Promise<(BudgetCycle & { officeUnitsSeeded?: boolean })[]> {
  const snap = await db
    .collection("colleges")
    .doc(collegeId)
    .collection("budgetCycles")
    .where("status", "==", "APPROVED")
    .get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as BudgetCycle & { officeUnitsSeeded?: boolean })
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
}

/**
 * Ensures an active office unit (or an HOD's active department) has a
 * PENDING_SUBMISSION stub for the latest APPROVED budget cycle when that cycle
 * was approved before office-unit seeding or before the user/department existed.
 */
export async function ensureUnitOrHodCycleStub(params: {
  db: Firestore;
  collegeId: string;
  session: { uid: string; role: string };
  officeUnit: BudgetOfficeUnitConfig | null | undefined;
  existingRequests: BudgetRequest[];
}): Promise<BudgetRequest[]> {
  const { db, collegeId, session, officeUnit, existingRequests } = params;

  if (officeUnit && officeUnit.hidden) return [];
  if (!officeUnit && session.role !== "HOD") return [];

  const approvedCycles = await getApprovedCycles(db, collegeId);
  const latestCycle = approvedCycles[0];
  if (!latestCycle) return [];

  if (existingRequests.some((r) => r.budgetCycleId === latestCycle.id)) {
    return [];
  }

  const budgetRequestsColl = db.collection("colleges").doc(collegeId).collection("budgetRequests");
  const created: BudgetRequest[] = [];
  const now = new Date();

  if (officeUnit) {
    const profile = await resolveUserProfile(db, collegeId, session.uid);
    const stubRef = budgetRequestsColl.doc(`${latestCycle.id}_unit_${officeUnit.role}`);
    const payload = {
      collegeId,
      budgetCycleId: latestCycle.id,
      hodUid: session.uid,
      hodName: profile.name || officeUnit.label,
      department: officeUnit.departmentName,
      unitType: "OFFICE_UNIT" as const,
      unitRole: officeUnit.role,
      academicYear: latestCycle.financialYear,
      title: latestCycle.title,
      requestDate: now.toISOString(),
      nonRecurring: [],
      recurring: [],
      status: "PENDING_SUBMISSION" as const,
      history: [],
      createdAt: now,
      updatedAt: now,
    };

    const inserted = await db.runTransaction(async (tx) => {
      const snap = await tx.get(stubRef);
      if (snap.exists) return null;
      tx.set(stubRef, payload);
      return normalizeBudgetRequest({ id: stubRef.id, ...payload } as unknown as BudgetRequest);
    });
    if (inserted) created.push(inserted);
    return created;
  }

  // HOD fallback for active departments created after the cycle was approved
  const hodDepts = await resolveHodDepartments(db, collegeId, session.uid);
  if (hodDepts.length === 0) return [];
  const deptsSnap = await db
    .collection("colleges")
    .doc(collegeId)
    .collection("departments")
    .where("isActive", "==", true)
    .get();

  const matchingDepts = deptsSnap.docs.filter((d) => {
    const name = (d.data() as { name?: string }).name ?? "";
    return hodDepts.includes(name);
  });

  const profile = await resolveUserProfile(db, collegeId, session.uid);
  for (const deptDoc of matchingDepts) {
    const dept = deptDoc.data() as { name?: string; hodUid?: string; hodName?: string };
    const stubRef = budgetRequestsColl.doc(`${latestCycle.id}_${deptDoc.id}`);
    const payload = {
      collegeId,
      budgetCycleId: latestCycle.id,
      hodUid: dept.hodUid || session.uid,
      hodName: dept.hodName || profile.name,
      department: dept.name ?? "",
      unitType: "DEPARTMENT" as const,
      academicYear: latestCycle.financialYear,
      title: latestCycle.title,
      requestDate: now.toISOString(),
      nonRecurring: [],
      recurring: [],
      status: "PENDING_SUBMISSION" as const,
      history: [],
      createdAt: now,
      updatedAt: now,
    };

    const inserted = await db.runTransaction(async (tx) => {
      const snap = await tx.get(stubRef);
      if (snap.exists) return null;
      tx.set(stubRef, payload);
      return normalizeBudgetRequest({ id: stubRef.id, ...payload } as unknown as BudgetRequest);
    });
    if (inserted) created.push(inserted);
  }

  return created;
}

/**
 * One-time backfill for APPROVED cycles that were approved before office-unit
 * seeding existed. Once `officeUnitsSeeded: true` is recorded on the cycle,
 * subsequent calls do zero extra queries.
 */
export async function backfillCycleOfficeUnitsIfNeeded(params: {
  db: Firestore;
  collegeId: string;
  targetCycleId?: string | null;
}): Promise<BudgetRequest[]> {
  const { db, collegeId, targetCycleId } = params;
  const approvedCycles = await getApprovedCycles(db, collegeId);
  const candidates = approvedCycles.filter((c) => {
    if (targetCycleId && c.id !== targetCycleId) return false;
    return c.officeUnitsSeeded !== true;
  });
  if (candidates.length === 0) return [];

  const activeOfficeRoles = ACTIVE_BUDGET_OFFICE_UNITS.map((u) => u.role);
  const usersColl = db.collection("colleges").doc(collegeId).collection("users");
  const budgetRequestsColl = db.collection("colleges").doc(collegeId).collection("budgetRequests");
  const now = new Date();
  const created: BudgetRequest[] = [];

  for (const cycle of candidates) {
    const cycleRef = db.collection("colleges").doc(collegeId).collection("budgetCycles").doc(cycle.id);
    const createdInCycle = await db.runTransaction(async (tx) => {
      const freshCycle = await tx.get(cycleRef);
      const freshData = freshCycle.data() as (BudgetCycle & { officeUnitsSeeded?: boolean }) | undefined;
      if (!freshCycle.exists || !freshData || freshData.status !== "APPROVED" || freshData.officeUnitsSeeded === true) {
        return [] as BudgetRequest[];
      }

      const [existingCycleReqsSnap, officeByPrimarySnap, officeBySeatSnap] = await Promise.all([
        tx.get(budgetRequestsColl.where("budgetCycleId", "==", cycle.id)),
        tx.get(usersColl.where("role", "in", activeOfficeRoles)),
        tx.get(usersColl.where("seatRoles", "array-contains-any", activeOfficeRoles)),
      ]);

      const existingDepts = new Set(
        existingCycleReqsSnap.docs.map((d) => ((d.data() as { department?: string }).department ?? "").trim()).filter(Boolean)
      );
      const holdersByRole = new Map<string, { uid: string; name: string }[]>();
      const seenKeys = new Set<string>();
      for (const uDoc of [...officeByPrimarySnap.docs, ...officeBySeatSnap.docs]) {
        const uData = uDoc.data() as { role?: string; seatRoles?: string[]; isActive?: boolean; name?: string };
        if (uData.isActive === false) continue;
        const held = orderHeldRoles(uData.role ?? "", uData.seatRoles ?? []);
        for (const r of activeOfficeRoles) {
          if (!held.includes(r)) continue;
          const key = `${r}:${uDoc.id}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          const list = holdersByRole.get(r) ?? [];
          list.push({ uid: uDoc.id, name: uData.name ?? r });
          holdersByRole.set(r, list);
        }
      }

      const stubRefs = ACTIVE_BUDGET_OFFICE_UNITS.map((unit) => ({
        unit,
        ref: budgetRequestsColl.doc(`${cycle.id}_unit_${unit.role}`),
      }));
      const stubSnaps = await Promise.all(stubRefs.map((entry) => tx.get(entry.ref)));

      const added: BudgetRequest[] = [];
      for (let i = 0; i < stubRefs.length; i++) {
        const { unit, ref } = stubRefs[i];
        if (stubSnaps[i].exists || existingDepts.has(unit.departmentName)) continue;
        const holders = holdersByRole.get(unit.role) ?? [];
        if (holders.length === 0) continue;
        const lead = holders[0];
        const payload = {
          collegeId,
          budgetCycleId: cycle.id,
          hodUid: lead.uid,
          hodName: lead.name,
          department: unit.departmentName,
          unitType: "OFFICE_UNIT" as const,
          unitRole: unit.role,
          academicYear: freshData.financialYear,
          title: freshData.title,
          requestDate: now.toISOString(),
          nonRecurring: [],
          recurring: [],
          status: "PENDING_SUBMISSION" as const,
          history: [],
          createdAt: now,
          updatedAt: now,
        };
        tx.set(ref, payload);
        added.push(normalizeBudgetRequest({ id: ref.id, ...payload } as unknown as BudgetRequest));
      }

      tx.update(cycleRef, { officeUnitsSeeded: true });
      return added;
    });

    created.push(...createdInCycle);
  }

  return created;
}
