import type { DocumentSnapshot, Precondition } from "firebase-admin/firestore";

// "Write only if nobody changed it since I read it": pass `unchangedSince(snap)` to update() / delete(), and treat a
// `isStaleWrite` failure as a 409.

export const unchangedSince = (snap: DocumentSnapshot): [Precondition] | [] =>
  snap.updateTime ? [{ lastUpdateTime: snap.updateTime }] : [];

export const RECORD_CHANGED = "Unable to save. This record was changed by someone else. Reload and try again.";

// A stored Timestamp / Date, or the same value after its trip through JSON.
function millisOf(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") {
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const t = value as { _seconds?: number; _nanoseconds?: number; seconds?: number; nanoseconds?: number } | null | undefined;
  const seconds = t?._seconds ?? t?.seconds;
  if (typeof seconds !== "number") return null;
  return seconds * 1000 + Math.floor((t?._nanoseconds ?? t?.nanoseconds ?? 0) / 1_000_000);
}

/**
 * Whether the record moved on since the editor loaded it (`expected` = the `updatedAt` it was given). An editor that
 * sends none, or a record that carries none, is not judged.
 */
export function changedSinceLoaded(storedUpdatedAt: unknown, expected: unknown): boolean {
  const stored = millisOf(storedUpdatedAt);
  const loaded = millisOf(expected);
  return stored !== null && loaded !== null && stored !== loaded;
}

export const isStaleWrite = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === 9 || (err instanceof Error && err.message.includes("FAILED_PRECONDITION"));
