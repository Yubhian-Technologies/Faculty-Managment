import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

// Import, publish and delete of one course + semester take turns. Each checks what is already stored and writes
// afterwards (too many documents for one transaction), so two at once would both pass the check.

/** A lock left by a request that died is taken over after this. */
const STALE_MS = 10 * 60_000;

export const RESULTS_BUSY = "Unable to continue: another results upload or publish for this semester is running. Try again shortly.";

/** Runs `fn` holding the lock; null when someone else holds it. */
export async function withResultsLock<T>(db: Firestore, collegeId: string, courseKey: string, semester: number, fn: () => Promise<T>): Promise<T | null> {
  const ref = db.collection("colleges").doc(collegeId).collection("semesterResultLocks")
    .doc(`${courseKey}_s${semester}`.replace(/\//g, "-"));
  const token = randomUUID();
  const taken = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && Date.now() - Number(snap.get("at") ?? 0) < STALE_MS) return false;
    tx.set(ref, { token, at: Date.now() });
    return true;
  });
  if (!taken) return null;
  try {
    return await fn();
  } finally {
    await db.runTransaction(async (tx) => { if ((await tx.get(ref)).get("token") === token) tx.delete(ref); })
      .catch((err) => console.error("[examResults] lock release", err));
  }
}
