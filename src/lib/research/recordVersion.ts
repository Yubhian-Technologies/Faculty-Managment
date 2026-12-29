// A research record's VERSION, for optimistic concurrency between R&D's decision and the owner's edits:
// its `updatedAt` in milliseconds. Every write to a record (an edit, a decision, a Coordinator's action) stamps a new
// `updatedAt`, so "the version I was shown" equals "the version stored now" only if nothing has changed in between.
//
// Pure and used on BOTH sides: the server reads the stored value (a Firestore Timestamp / Date), the browser reads the
// same value as the list sent it (`{ _seconds, _nanoseconds }` after JSON), and both must give the same number.
// A record with no `updatedAt` has version 0.

export function recordVersion(updatedAt: unknown): number {
  if (updatedAt === null || updatedAt === undefined || updatedAt === "") return 0;
  if (typeof updatedAt === "number") return Number.isFinite(updatedAt) ? Math.trunc(updatedAt) : 0;
  if (updatedAt instanceof Date) return updatedAt.getTime();
  if (typeof updatedAt === "string") {
    const n = Number(updatedAt);
    if (updatedAt.trim() !== "" && Number.isFinite(n)) return Math.trunc(n);
    const t = Date.parse(updatedAt);
    return Number.isNaN(t) ? 0 : t;
  }
  const o = updatedAt as { toMillis?: () => number; _seconds?: number; _nanoseconds?: number; seconds?: number; nanoseconds?: number };
  if (typeof o.toMillis === "function") return o.toMillis();
  const seconds = o._seconds ?? o.seconds;
  if (typeof seconds === "number") return seconds * 1000 + Math.floor((o._nanoseconds ?? o.nanoseconds ?? 0) / 1e6);
  return 0;
}
