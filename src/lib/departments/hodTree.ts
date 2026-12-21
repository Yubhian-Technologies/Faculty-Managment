import type { Firestore } from "firebase-admin/firestore";

// Roll-up for places that identify a department by its exact NAME (leave approval queues, HOD notifications, the leave
// register). A department with sub-departments (hasSubDepartments + children pointing at it through parentDepartmentId -
// the same rule lib/departments/scope.ts uses) is headed by its own HOD, who manages the whole tree: a request from a
// sub-department's faculty reaches the sub-HOD AND the parent's HOD, and the parent's HOD sees every sub-department.
// Never goes down more than the tree allows and never reaches a sibling or an unrelated department.

interface DeptRow { id: string; name: string; parentDepartmentId?: string; hasSubDepartments?: boolean }

const CACHE_MS = 20_000;
const cache = new Map<string, { at: number; rows: DeptRow[] }>();

/** Called when departments change (and by tests). */
export function forgetDepartmentTree(collegeId?: string): void {
  if (collegeId) cache.delete(collegeId); else cache.clear();
}

async function loadRows(db: Firestore, collegeId: string): Promise<DeptRow[]> {
  const live = !process.env.FIRESTORE_EMULATOR_HOST && !process.env.VITEST;
  const hit = cache.get(collegeId);
  if (live && hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const snap = await db.collection("colleges").doc(collegeId).collection("departments").select("name", "parentDepartmentId", "hasSubDepartments").get();
  const rows = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<DeptRow, "id">) }))
    .filter((d) => typeof d.name === "string" && d.name.trim() !== "");
  if (live) cache.set(collegeId, { at: Date.now(), rows });
  return rows;
}

/** `names` plus the names of every sub-department of those that have sub-departments. Order kept, no duplicates. */
export async function withSubDepartmentNames(db: Firestore, collegeId: string, names: string[]): Promise<string[]> {
  const wanted = names.map((n) => n.trim()).filter(Boolean);
  if (wanted.length === 0) return [];
  try {
    const rows = await loadRows(db, collegeId);
    const out = new Set(wanted);
    for (const n of wanted) {
      const dept = rows.find((r) => r.name === n);
      if (!dept?.hasSubDepartments) continue;
      for (const c of rows) if (c.parentDepartmentId === dept.id) out.add(c.name);
    }
    return [...out];
  } catch {
    return wanted; // never blocks: the old, exact-name answer
  }
}

/** The parent chain of a department, nearest first (names). Empty when it is top level or unknown. */
export async function parentDepartmentNames(db: Firestore, collegeId: string, name: string): Promise<string[]> {
  try {
    const rows = await loadRows(db, collegeId);
    const out: string[] = [];
    const seen = new Set<string>();
    let cur = rows.find((r) => r.name === name.trim());
    while (cur?.parentDepartmentId && !seen.has(cur.parentDepartmentId)) {
      seen.add(cur.parentDepartmentId);
      const parent = rows.find((r) => r.id === cur!.parentDepartmentId);
      if (!parent) break;
      out.push(parent.name);
      cur = parent;
    }
    return out;
  } catch {
    return [];
  }
}

/** The HOD uids of every department ABOVE `name` (its parent, then that one's parent): they manage it too. */
export async function parentHeadUids(db: Firestore, collegeId: string, name: string): Promise<string[]> {
  const parents = await parentDepartmentNames(db, collegeId, name);
  if (parents.length === 0) return [];
  const { getDepartmentHeadUids } = await import("@/lib/notify");
  const out = new Set<string>();
  for (const p of parents) for (const u of await getDepartmentHeadUids(db, collegeId, p)) out.add(u);
  return [...out];
}
