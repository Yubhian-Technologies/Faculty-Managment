import type { DocumentSnapshot, Precondition } from "firebase-admin/firestore";

// "Write only if nobody changed it since I read it": pass `unchangedSince(snap)` to update() / delete(), and treat a
// `isStaleWrite` failure as a 409.

export const unchangedSince = (snap: DocumentSnapshot): [Precondition] | [] =>
  snap.updateTime ? [{ lastUpdateTime: snap.updateTime }] : [];

export const isStaleWrite = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === 9 || (err instanceof Error && err.message.includes("FAILED_PRECONDITION"));
