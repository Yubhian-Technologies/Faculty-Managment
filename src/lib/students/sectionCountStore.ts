import { FieldValue, type Firestore } from "firebase-admin/firestore";

// The college's student counts per (department, section, year, cross-listed department, course), kept in ONE small
// document so a rebuild is a single read instead of a scan of every student. Read models like this are written only by
// the server (the admin SDK), so no client rule or index is involved.
//
//   colleges/{c}/readModels/sectionCounts  { data, version, builtAtVersion, computedAt }
//
// `version` goes up by one every time students change (`markSectionCountsStale`, called from the same place that already
// clears the in-memory copies). The stored counts are fresh only while `builtAtVersion` equals `version`, so a change made
// while a rebuild is running can never be saved as fresh: the rebuild writes only if the version is still the one it read.
// A copy older than MAX_AGE_MS is rebuilt anyway, which also covers scripts that edit students outside the app.

/** [department, section, year, secondaryDepartment, courseId, students] */
export type CountGroup = [string, string, number, string, string, number];

export const MAX_AGE_MS = 6 * 60 * 60_000;

const ref = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("readModels").doc("sectionCounts");

export interface StoredCounts {
  /** The stored counts when they are current, else null. */
  groups: CountGroup[] | null;
  /** The version seen now; pass it back to `storeCounts` so a rebuild that raced a change is not saved. */
  version: number;
}

export async function loadStoredCounts(db: Firestore, collegeId: string, now = Date.now()): Promise<StoredCounts> {
  const snap = await ref(db, collegeId).get();
  if (!snap.exists) return { groups: null, version: 0 };
  const d = snap.data() as { data?: string; version?: number; builtAtVersion?: number; computedAt?: number };
  const version = d.version ?? 0;
  if (typeof d.data !== "string" || d.builtAtVersion !== version || typeof d.computedAt !== "number" || now - d.computedAt > MAX_AGE_MS) {
    return { groups: null, version };
  }
  try {
    const groups = JSON.parse(d.data) as CountGroup[];
    return { groups: Array.isArray(groups) ? groups : null, version };
  } catch {
    return { groups: null, version };
  }
}

/** Saves a rebuilt count only if no student change happened since `version` was read. Returns whether it was saved. */
export async function storeCounts(db: Firestore, collegeId: string, version: number, groups: CountGroup[], now = Date.now()): Promise<boolean> {
  const r = ref(db, collegeId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(r);
    if ((snap.exists ? ((snap.data() as { version?: number }).version ?? 0) : 0) !== version) return false;
    tx.set(r, { data: JSON.stringify(groups), version, builtAtVersion: version, computedAt: now }, { merge: true });
    return true;
  });
}

/** Students changed: the stored counts are out of date until the next rebuild. */
export async function markSectionCountsStale(db: Firestore, collegeId: string): Promise<void> {
  await ref(db, collegeId).set({ version: FieldValue.increment(1) }, { merge: true });
}
