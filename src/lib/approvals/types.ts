// A small, domain-agnostic approval-workflow engine. Nothing in src/lib/approvals
// knows what is being approved: a "kind" (student permission, a faculty request,
// ...) plugs in through the ApprovalKind contract in ports.ts, and the engine
// provides the lifecycle, routing, audit trail, inbox index and effect
// bookkeeping. Student permissions are the first kind; adding another is a new
// kind module, not a new engine.

/** Opaque to the engine; a kind defines its own stages (e.g. "HOD", "PRINCIPAL"). */
export type StageId = string;

export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "REVOKED";

export type ApprovalAction =
  | "SUBMIT" | "APPROVE" | "REJECT" | "CANCEL" | "REVOKE" | "SKIP" | "ESCALATE"
  // Changes by someone other than a decider that a kind records in the same trail: an edit, a return for correction,
  // the requester's resubmission, and documents added.
  | "EDIT" | "RETURN" | "RESUBMIT" | "DOCUMENT"
  // Post-approval proof: uploaded, verified (or documents received), returned, rejected.
  | "PROOF_SUBMIT" | "PROOF_VERIFY" | "PROOF_RETURN" | "PROOF_REJECT";

export interface ApprovalEvent {
  action: ApprovalAction;
  at: string; // ISO
  actorUid: string;
  actorName: string;
  /** Stage the action was taken at (absent for SUBMIT / CANCEL). */
  stage?: StageId;
  remark?: string;
}

/** Whether a kind's side effects (e.g. attendance marking) have been applied. */
export type EffectStatus = "NONE" | "PENDING" | "APPLIED" | "FAILED";

export interface ApprovalRequest<P = unknown> {
  id: string;
  kind: string;
  collegeId: string;
  status: RequestStatus;
  /** Ordered stages this request must clear. */
  chain: StageId[];
  /** Index into `chain` of the stage awaiting a decision (== chain.length once finished). */
  stageIndex: number;
  /**
   * Inbox index: "<stage>|<scope>" while PENDING, null otherwise. One equality
   * (or `in`) query on this field answers "what is waiting for me".
   */
  pendingKey: string | null;
  /**
   * The other inbox keys of an "either / or" step (stages.ts): `pendingKey` holds the first approver's key, these the
   * rest. Absent otherwise, and once the request stops waiting.
   */
  altPendingKeys?: string[];
  /**
   * When the stage now waiting for a decision runs out of time and the request moves up a level (ISO), or null
   * when that stage has no time limit (or is the last one). Indexed on its own: the escalation sweep asks only
   * "which requests are overdue?" with one range query, so it reads nothing else.
   */
  escalateAt?: string | null;
  /** Hours each stage may take before escalating, aligned with `chain` (null / 0 = no limit). Fixed when the request is raised. */
  stageHours?: (number | null)[];
  /** Opaque grouping the kind's stage resolvers use (usually the department). */
  scope: string;
  requesterUid: string;
  requesterName: string;
  /** Who raised it, in the kind's own terms (e.g. "STUDENT" / "FACULTY"). */
  requesterType: string;
  payload: P;
  history: ApprovalEvent[];
  effectStatus: EffectStatus;
  effectError?: string;
  /** Bumped on every write; the store uses it for optimistic concurrency. */
  version: number;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  decidedAt?: string; // ISO - set when it leaves PENDING for APPROVED / REJECTED
}

export class ApprovalError extends Error {
  constructor(
    public readonly code:
      | "NOT_PENDING" | "NOT_APPROVED" | "EMPTY_CHAIN" | "DUPLICATE_STAGE" | "FORBIDDEN"
      | "NOT_FOUND" | "CONFLICT" | "REMARK_REQUIRED" | "INVALID",
    message: string,
    public readonly status: number = 400
  ) {
    super(message);
    this.name = "ApprovalError";
  }
}

/**
 * The approver decided from a copy of the request: if it has changed since (another document, an edit), they must look
 * again. No version = a caller that does not send one.
 */
export function assertSameVersion(req: { version: number }, expected: number | undefined): void {
  if (expected !== undefined && req.version !== expected) {
    throw new ApprovalError("CONFLICT", "This request has changed since you opened it. Refresh the page and check it again.", 409);
  }
}

/**
 * How long an after-commit step may stay PENDING before it is treated as interrupted (the server stopped mid-way, so
 * nothing marked it FAILED). Longer than any request can run, so a step still under way is not started a second time.
 */
export const EFFECT_STALE_MS = 10 * 60_000;

/** Did the after-commit step fail, or stop without finishing? Both can be run again. */
export function isEffectStuck(req: { effectStatus?: string; updatedAt?: string }, now: number = Date.now()): boolean {
  if (req.effectStatus === "FAILED") return true;
  return req.effectStatus === "PENDING" && !!req.updatedAt && now - Date.parse(req.updatedAt) >= EFFECT_STALE_MS;
}
