import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { StrengthRow } from "./types";

// The 10-field projection of every student that Student Strength counts (load.ts), kept in a few small documents so a
// dashboard needs a handful of reads instead of a scan of every student. Server-only (admin SDK): no rule, no index.
//
//   colleges/{c}/readModels/strengthRows         header { version, builtAtVersion, computedAt, chunks }
//   colleges/{c}/readModels/strengthRows_{n}     { data }   JSON rows, ROWS_PER_CHUNK each (well under the 1 MiB limit)
//
// Same rule as sectionCountStore.ts: `version` goes up when students change (markStrengthRowsStale), the copy is current
// only while `builtAtVersion === version`, a rebuild is saved only if the version is still the one it read, and a copy older
// than the caller's age limit is not used (that also covers writers that do not call the hook, and scripts).

export const ROWS_PER_CHUNK = 1200;

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("readModels");
const headerRef = (db: Firestore, collegeId: string) => col(db, collegeId).doc("strengthRows");
const chunkRef = (db: Firestore, collegeId: string, n: number) => col(db, collegeId).doc(`strengthRows_${n}`);

type Tuple = [string, ...(string | number | null)[]];
const toTuple = (r: StrengthRow): Tuple => [r.id, r.name ?? null, r.rollNumber ?? null, r.department ?? null, r.secondaryDepartment ?? null, r.course ?? null, r.courseId ?? null, r.year ?? null, r.section ?? null, r.status ?? null, r.batch ?? null];
const orUndef = <T,>(v: T | null): T | undefined => (v === null ? undefined : v);
const fromTuple = (t: Tuple): StrengthRow => ({
  id: t[0],
  name: orUndef(t[1]) as StrengthRow["name"],
  rollNumber: orUndef(t[2]) as StrengthRow["rollNumber"],
  department: orUndef(t[3]) as StrengthRow["department"],
  secondaryDepartment: orUndef(t[4]) as StrengthRow["secondaryDepartment"],
  course: orUndef(t[5]) as StrengthRow["course"],
  courseId: orUndef(t[6]) as StrengthRow["courseId"],
  year: orUndef(t[7]) as StrengthRow["year"],
  section: orUndef(t[8]) as StrengthRow["section"],
  status: orUndef(t[9]) as StrengthRow["status"],
  batch: orUndef(t[10]) as StrengthRow["batch"],
});

export interface StoredRows {
  /** The stored rows when current and young enough, else null. */
  rows: StrengthRow[] | null;
  /** The version seen now; pass it to `storeRows` so a rebuild that raced a change is not saved. */
  version: number;
}

/** `useCopy: false` reads only the header (a caller that will scan anyway still needs the version). */
export async function loadStoredRows(db: Firestore, collegeId: string, opts: { maxAgeMs: number; useCopy?: boolean; now?: number }): Promise<StoredRows> {
  const now = opts.now ?? Date.now();
  const snap = await headerRef(db, collegeId).get();
  if (!snap.exists) return { rows: null, version: 0 };
  const h = snap.data() as { version?: number; builtAtVersion?: number; computedAt?: number; chunks?: number };
  const version = h.version ?? 0;
  if (opts.useCopy === false || h.builtAtVersion !== version || typeof h.computedAt !== "number" || now - h.computedAt > opts.maxAgeMs || !Number.isInteger(h.chunks) || (h.chunks as number) < 0) {
    return { rows: null, version };
  }
  const chunks = await Promise.all(Array.from({ length: h.chunks as number }, (_, n) => chunkRef(db, collegeId, n).get()));
  const rows: StrengthRow[] = [];
  try {
    for (const c of chunks) {
      if (!c.exists || typeof (c.data() as { data?: unknown }).data !== "string") return { rows: null, version };
      for (const t of JSON.parse((c.data() as { data: string }).data) as Tuple[]) rows.push(fromTuple(t));
    }
  } catch {
    return { rows: null, version };
  }
  return { rows, version };
}

/** Saves a scan only if no student change happened since `version` was read. Returns whether it was saved. */
export async function storeRows(db: Firestore, collegeId: string, version: number, rows: StrengthRow[], now = Date.now()): Promise<boolean> {
  const chunks = Math.ceil(rows.length / ROWS_PER_CHUNK);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(headerRef(db, collegeId));
    if ((snap.exists ? ((snap.data() as { version?: number }).version ?? 0) : 0) !== version) return false;
    for (let n = 0; n < chunks; n++) {
      tx.set(chunkRef(db, collegeId, n), { data: JSON.stringify(rows.slice(n * ROWS_PER_CHUNK, (n + 1) * ROWS_PER_CHUNK).map(toTuple)) });
    }
    tx.set(headerRef(db, collegeId), { version, builtAtVersion: version, computedAt: now, chunks }, { merge: true });
    return true;
  });
}

/** Students changed: the stored rows are out of date until the next scan. */
export async function markStrengthRowsStale(db: Firestore, collegeId: string): Promise<void> {
  await headerRef(db, collegeId).set({ version: FieldValue.increment(1) }, { merge: true });
}
