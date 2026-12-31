import { ApprovalError } from "./types";
import { stageOptions } from "./stages";
import type { ApprovalEvent, ApprovalRequest, StageId } from "./types";

// The request lifecycle as pure functions: (request, input) -> next request.
// No I/O, no clock (callers pass `at`), no authorisation - WHO may act is the
// kind's job (ports.ts canDecide); this only enforces what is legal when.
//
//   PENDING --approve--> PENDING (next stage) ... --approve (last)--> APPROVED
//   PENDING --reject--> REJECTED        PENDING --cancel--> CANCELLED
//   APPROVED --revoke--> REVOKED

export interface Actor { uid: string; name: string }

/** When the stage at `index` runs out of time: `at` plus its hours, or null (no limit, or the last stage - nobody is above it). */
export function deadlineFor(chain: readonly StageId[], stageHours: readonly (number | null)[] | undefined, index: number, at: string): string | null {
  const hours = stageHours?.[index];
  if (!hours || hours <= 0 || index >= chain.length - 1) return null;
  return new Date(Date.parse(at) + hours * 3_600_000).toISOString();
}

export const pendingKeyFor = (stage: StageId, scope: string) => `${stage}|${scope}`;

/** The inbox keys of a waiting step: one per approver it names. */
function inboxOf(stage: StageId, stageScope: (stage: StageId) => string): Pick<ApprovalRequest, "pendingKey" | "altPendingKeys"> {
  const [first, ...rest] = stageOptions(stage).map((s) => pendingKeyFor(s, stageScope(s)));
  return { pendingKey: first, altPendingKeys: rest.length > 0 ? rest : undefined };
}

/** Nobody is being waited for any more. */
const NO_INBOX = { pendingKey: null, altPendingKeys: undefined };

function stamp(req: ApprovalRequest, at: string): Pick<ApprovalRequest, "version" | "updatedAt"> {
  return { version: req.version + 1, updatedAt: at };
}

function event(action: ApprovalEvent["action"], actor: Actor, at: string, stage?: StageId, remark?: string): ApprovalEvent {
  return { action, at, actorUid: actor.uid, actorName: actor.name, ...(stage ? { stage } : {}), ...(remark?.trim() ? { remark: remark.trim() } : {}) };
}

/** Validates a chain: non-empty and free of repeats. Returns it unchanged. */
export function assertChain(chain: readonly StageId[]): StageId[] {
  if (chain.length === 0) throw new ApprovalError("EMPTY_CHAIN", "An approval route needs at least one stage");
  if (new Set(chain).size !== chain.length) throw new ApprovalError("DUPLICATE_STAGE", "An approval route can't repeat a stage");
  return [...chain];
}

/**
 * A new request at its first stage. `stageScope` maps a stage to the scope used
 * in the inbox key (e.g. HOD -> the department, PRINCIPAL -> "*").
 */
export function submit<P>(
  base: Pick<ApprovalRequest<P>, "id" | "kind" | "collegeId" | "scope" | "requesterUid" | "requesterName" | "requesterType" | "payload">,
  chain: readonly StageId[],
  stageScope: (stage: StageId) => string,
  actor: Actor,
  at: string,
  stageHours?: readonly (number | null)[]
): ApprovalRequest<P> {
  const stages = assertChain(chain);
  return {
    ...base,
    status: "PENDING",
    chain: stages,
    stageIndex: 0,
    ...inboxOf(stages[0], stageScope),
    escalateAt: deadlineFor(stages, stageHours, 0, at),
    ...(stageHours?.some((h) => !!h) ? { stageHours: [...stageHours] } : {}),
    history: [event("SUBMIT", actor, at)],
    effectStatus: "NONE",
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
}

export const currentStage = (req: Pick<ApprovalRequest, "status" | "chain" | "stageIndex">): StageId | null =>
  req.status === "PENDING" ? req.chain[req.stageIndex] ?? null : null;

function requirePending(req: ApprovalRequest): StageId {
  const stage = currentStage(req);
  if (!stage) throw new ApprovalError("NOT_PENDING", "This request is no longer awaiting a decision", 409);
  return stage;
}

/** Approves the current stage; the last stage finalises the request as APPROVED. */
export function approve<P>(
  req: ApprovalRequest<P>, actor: Actor, at: string, stageScope: (stage: StageId) => string, remark?: string
): ApprovalRequest<P> {
  const stage = requirePending(req);
  const history = [...req.history, event("APPROVE", actor, at, stage, remark)];
  const nextIndex = req.stageIndex + 1;
  if (nextIndex >= req.chain.length) {
    return { ...req, ...stamp(req, at), status: "APPROVED", stageIndex: nextIndex, ...NO_INBOX, escalateAt: null, history, decidedAt: at };
  }
  const next = req.chain[nextIndex];
  return { ...req, ...stamp(req, at), stageIndex: nextIndex, ...inboxOf(next, stageScope), escalateAt: deadlineFor(req.chain, req.stageHours, nextIndex, at), history };
}

/** Rejects at the current stage. A reason is required so the requester learns why. */
export function reject<P>(req: ApprovalRequest<P>, actor: Actor, at: string, remark: string): ApprovalRequest<P> {
  const stage = requirePending(req);
  if (!remark?.trim()) throw new ApprovalError("REMARK_REQUIRED", "Give a reason for rejecting");
  return {
    ...req, ...stamp(req, at), status: "REJECTED", ...NO_INBOX, escalateAt: null, decidedAt: at,
    history: [...req.history, event("REJECT", actor, at, stage, remark)],
  };
}

/** Withdraws a request that is still pending. */
export function cancel<P>(req: ApprovalRequest<P>, actor: Actor, at: string, remark?: string): ApprovalRequest<P> {
  requirePending(req);
  return { ...req, ...stamp(req, at), status: "CANCELLED", ...NO_INBOX, escalateAt: null, history: [...req.history, event("CANCEL", actor, at, undefined, remark)] };
}

/** Takes back an already-APPROVED request (its effects are undone by the kind). */
export function revoke<P>(req: ApprovalRequest<P>, actor: Actor, at: string, remark?: string, reasonOptional = false): ApprovalRequest<P> {
  if (req.status !== "APPROVED") throw new ApprovalError("NOT_APPROVED", "Only an approved request can be revoked", 409);
  if (!reasonOptional && !remark?.trim()) throw new ApprovalError("REMARK_REQUIRED", "Give a reason for revoking");
  return { ...req, ...stamp(req, at), status: "REVOKED", ...NO_INBOX, history: [...req.history, event("REVOKE", actor, at, req.chain[req.chain.length - 1], remark?.trim() || undefined)] };
}

/**
 * Moves a PENDING request past a stage nobody can act on (e.g. a class with no
 * incharge assigned), recording that it was skipped. Finalises like approve()
 * when it was the last stage.
 */
export function skipStage<P>(
  req: ApprovalRequest<P>, actor: Actor, at: string, stageScope: (stage: StageId) => string, reason: string
): ApprovalRequest<P> {
  const stage = requirePending(req);
  const history = [...req.history, event("SKIP", actor, at, stage, reason)];
  const nextIndex = req.stageIndex + 1;
  if (nextIndex >= req.chain.length) {
    return { ...req, ...stamp(req, at), status: "APPROVED", stageIndex: nextIndex, ...NO_INBOX, escalateAt: null, history, decidedAt: at };
  }
  const next = req.chain[nextIndex];
  return { ...req, ...stamp(req, at), stageIndex: nextIndex, ...inboxOf(next, stageScope), escalateAt: deadlineFor(req.chain, req.stageHours, nextIndex, at), history };
}

/**
 * One approval from whoever can decide the stage the request is waiting at closes the whole request as APPROVED:
 * the stages above are not asked (a single APPROVE is recorded, at the stage that decided).
 */
export function approveAndClose<P>(req: ApprovalRequest<P>, actor: Actor, at: string, remark?: string): ApprovalRequest<P> {
  const stage = requirePending(req);
  return {
    ...req, ...stamp(req, at), status: "APPROVED", stageIndex: req.chain.length, ...NO_INBOX, escalateAt: null, decidedAt: at,
    history: [...req.history, event("APPROVE", actor, at, stage, remark)],
  };
}

/**
 * The current stage ran out of time: the request moves up to the next stage (recorded as ESCALATE) with a fresh deadline.
 * Only legal once the deadline has passed and while a higher stage exists, so a stale sweep can never push a request twice.
 */
export function escalate<P>(
  req: ApprovalRequest<P>, actor: Actor, at: string, stageScope: (stage: StageId) => string
): ApprovalRequest<P> {
  const stage = requirePending(req);
  if (!req.escalateAt || req.escalateAt > at) throw new ApprovalError("NOT_PENDING", "This stage still has time left", 409);
  const nextIndex = req.stageIndex + 1;
  if (nextIndex >= req.chain.length) throw new ApprovalError("NOT_PENDING", "There is no higher stage to move this to", 409);
  const next = req.chain[nextIndex];
  const hours = req.stageHours?.[req.stageIndex];
  return {
    ...req, ...stamp(req, at), stageIndex: nextIndex, ...inboxOf(next, stageScope),
    escalateAt: deadlineFor(req.chain, req.stageHours, nextIndex, at),
    history: [...req.history, event("ESCALATE", actor, at, stage, `No response within ${hours ?? "the set"} hour${hours === 1 ? "" : "s"} - moved up to the next level`)],
  };
}
