import { FieldValue, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { clearEditTrail } from "@/lib/research/changeTracking";
import { recordVersion } from "@/lib/research/recordVersion";

// R&D's decision on a record (approve / reject), and the owner's / R&D's edits, made SAFE AGAINST EACH OTHER.
// Used by the nine id-keyed Research & Innovation modules (publications, consultancy, IPR, hackathons, innovations,
// Ph.D. supervision, research services, seed funding, sponsored projects). Every check and the write run in ONE
// Firestore transaction, so two people acting at once can never both succeed:
//
//   - a decision needs the record to be PENDING (verification is the only state R&D decides in; a record still with the
//     department's Coordinator, sent back, already approved or rejected is refused) and to be exactly the version R&D was
//     shown (`expectedVersion` = its `updatedAt` when the page loaded) - so content the owner edited after R&D opened the
//     record is never approved unseen, and the change trail R&D should have reviewed is never cleared by it;
//   - a double click, or two reviewers, decide once: the second finds it already decided (409) and nothing else is sent;
//   - an edit refuses to write when the record's status or version moved since the route read it (it was just reviewed, or
//     edited elsewhere), instead of recomputing "what changed since it was verified" from stale data or silently undoing
//     the decision.
// Notifications and audit entries are the CALLER's, sent only after this returns (so only the one winner sends them).

export class ReviewConflict extends Error {
  constructor(readonly status: number, message: string, readonly code: string) {
    super(message);
    this.name = "ReviewConflict";
  }
}

const WHY_NOT_PENDING: Record<string, string> = {
  APPROVED: "This record was already approved.",
  REJECTED: "This record was already rejected.",
  COORDINATOR_REVIEW: "This record is still with the department's R&D Coordinator.",
  SENT_BACK: "This record was sent back to the submitter for changes.",
};

/** The version the page was showing, as a number (a numeric string is accepted); null when it sent none / junk. */
export function parseExpectedVersion(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.trunc(raw) : null;
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  return null;
}

export interface ReviewDecisionInput {
  decision: "APPROVED" | "REJECTED";
  rejectionReason?: string;
  /** `updatedAt` of the record as the reviewer saw it (see recordVersion). */
  expectedVersion: unknown;
  reviewerUid: string;
  reviewerName: string;
  now: Date;
}

/**
 * Approves / rejects `ref` atomically. Returns the record as it stood just before the decision. Throws ReviewConflict
 * (400 no version sent, 404 gone, 409 not pending or changed since the reviewer opened it).
 */
export async function applyReviewDecision(db: Firestore, ref: DocumentReference, input: ReviewDecisionInput): Promise<Record<string, unknown>> {
  if (input.decision !== "APPROVED" && input.decision !== "REJECTED") throw new ReviewConflict(400, "Select approve or reject.", "INVALID");
  const expected = parseExpectedVersion(input.expectedVersion);
  if (expected === null) throw new ReviewConflict(400, "Reload the page and try again.", "VERSION_REQUIRED");

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ReviewConflict(404, "Record not found. It may have been deleted.", "NOT_FOUND");
    const cur = snap.data() as Record<string, unknown>;
    const status = typeof cur.status === "string" ? cur.status : undefined;
    if (status !== "PENDING") {
      throw new ReviewConflict(409, `${(status && WHY_NOT_PENDING[status]) || "This record is not waiting for verification."} Reload the page to see its current state.`, "BAD_STATE");
    }
    if (recordVersion(cur.updatedAt) !== expected) {
      throw new ReviewConflict(409, "This record was changed after you opened it. Reload the page and review the latest version.", "STALE");
    }
    tx.update(ref, {
      status: input.decision,
      reviewedBy: input.reviewerUid,
      reviewedByName: input.reviewerName,
      reviewedAt: input.now,
      updatedAt: input.now,
      ...(input.decision === "APPROVED" ? clearEditTrail() : {}),
      ...(input.decision === "REJECTED" ? { rejectionReason: input.rejectionReason ?? "" } : { rejectionReason: FieldValue.delete() }),
    });
    return cur;
  });
}

/**
 * `ref.update(updates)` that only happens if the record is still the one the route READ (`seen`): same status, same
 * version. Otherwise a ReviewConflict 409 and nothing is written, so an edit worked out against an old copy can't undo
 * a decision made meanwhile or build its change trail from a status that has since changed.
 */
export async function updateIfUnchanged(
  db: Firestore, ref: DocumentReference, seen: { data(): unknown }, updates: Record<string, unknown>,
): Promise<void> {
  const before = (seen.data() ?? {}) as Record<string, unknown>;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new ReviewConflict(404, "Record not found. It may have been deleted.", "NOT_FOUND");
    const cur = snap.data() as Record<string, unknown>;
    if (cur.status !== before.status || recordVersion(cur.updatedAt) !== recordVersion(before.updatedAt)) {
      throw new ReviewConflict(409, "This record changed while you were working on it (it may have just been reviewed). Reload the page and try again.", "STALE");
    }
    tx.update(ref, updates);
  });
}
