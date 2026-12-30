// Who may act on a department transfer request (faculty and supporting staff). Accepting marks it PROCESSING while the
// move runs; if the server stops midway it stays there, and the accepting HOD may run Accept again after this long.
export const TRANSFER_STUCK_AFTER_MS = 10 * 60 * 1000;

type Claimable = { status?: unknown; decidedAt?: unknown };

function millisOf(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  const t = v as { toMillis?: () => number } | null | undefined;
  return typeof t?.toMillis === "function" ? t.toMillis() : 0;
}

export const isStuckTransfer = (r: Claimable, now = Date.now()) =>
  r.status === "PROCESSING" && now - millisOf(r.decidedAt) >= TRANSFER_STUCK_AFTER_MS;

type Ref = FirebaseFirestore.DocumentReference;

/**
 * After a failed accept. Not moved yet: the request waits again. Already moved: it must not wait, because Reject,
 * Cancel or a fresh Accept would record the opposite of what happened - it stays PROCESSING and can be retried now.
 * A person who can't be read counts as moved: Retry handles both.
 */
export async function releaseClaim(request: Ref, person: Ref, toDepartment: string) {
  const moved = await person.get().then((s) => s.get("department") === toDepartment).catch(() => true);
  await request.update(moved ? { decidedAt: new Date(0) } : { status: "PENDING" });
}

/** A waiting request takes any action; a stuck one only Accept (handovers may already be made). */
export const canClaimTransfer = (r: Claimable, action: "accept" | "reject" | "cancel", now = Date.now()) =>
  r.status === "PENDING" || (action === "accept" && isStuckTransfer(r, now));
