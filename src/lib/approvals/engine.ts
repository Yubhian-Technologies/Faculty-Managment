import { ApprovalError, assertSameVersion } from "./types";
import type { ApprovalRequest, StageId } from "./types";
import { approve, approveAndClose, cancel, currentStage, escalate, reject, revoke, skipStage, submit, type Actor } from "./stateMachine";
import type { ApprovalKind, ApprovalStore, EngineEvent, EventSink } from "./ports";

export interface EngineDeps<P, C, Tx> {
  kind: ApprovalKind<P, C, Tx>;
  store: ApprovalStore<Tx>;
  onEvent?: EventSink<P>;
  now?: () => Date;
  newId?: () => string;
}

export interface SubmitInput<P> {
  collegeId: string;
  scope: string;
  requester: Actor & { type: string };
  payload: P;
  chain: readonly StageId[];
  /** Hours each stage may take before the request moves up a level, aligned with `chain` (null / 0 = no limit). */
  stageHours?: readonly (number | null)[];
}

const SYSTEM: Actor = { uid: "system", name: "System" };
const MAX_AUTO_SKIPS = 8;

/**
 * The workflow orchestrator for one kind. All state changes go through the
 * store's atomic update, authorisation is delegated to the kind, and side
 * effects are split in two so a failure can't leave things half done:
 * `applyInTransaction` commits with the decision; `afterApproved/Revoked` run
 * after it and are recorded (effectStatus) so a failure is visible and retryable.
 */
export function createApprovalEngine<P, C, Tx = unknown>(deps: EngineDeps<P, C, Tx>) {
  const { kind, store } = deps;
  const iso = () => (deps.now?.() ?? new Date()).toISOString();
  const newId = deps.newId ?? (() => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
  const scopeOf = (req: Pick<ApprovalRequest<P>, "scope" | "payload">) => (stage: StageId) => kind.stageScope(stage, req);

  async function emit(event: EngineEvent, req: ApprovalRequest<P>) {
    try { await deps.onEvent?.(req.collegeId, event, req); } catch { /* notifications are best-effort */ }
  }

  /** Moves past non-final stages nobody can act on, recording each skip. */
  async function skipUnactionable(ctx: C, req: ApprovalRequest<P>): Promise<ApprovalRequest<P>> {
    let cur = req;
    for (let i = 0; i < MAX_AUTO_SKIPS; i++) {
      const stage = currentStage(cur);
      const isLast = cur.stageIndex >= cur.chain.length - 1;
      if (!stage || isLast || !kind.isStageActionable) break;
      if (await kind.isStageActionable(ctx, cur, stage)) break;
      cur = skipStage(cur, SYSTEM, iso(), scopeOf(cur), `No ${stage} available - passed to the next stage`);
    }
    return cur;
  }

  async function authorise(ctx: C, req: ApprovalRequest<P>, actor: Actor): Promise<StageId> {
    const stage = currentStage(req);
    if (!stage) throw new ApprovalError("NOT_PENDING", "This request is no longer awaiting a decision", 409);
    if (!(await kind.canDecide(ctx, req, stage, actor))) {
      throw new ApprovalError("FORBIDDEN", "Unable to decide this request. It is waiting for another approver.", 403);
    }
    return stage;
  }

  async function runAfter(ctx: C, req: ApprovalRequest<P>, hook: "afterApproved" | "afterRevoked" | "afterCancelled"): Promise<ApprovalRequest<P>> {
    const fn = kind[hook];
    if (!fn) return req;
    try {
      await fn.call(kind, ctx, req);
      return await store.update<P, ApprovalRequest<P>>(req.collegeId, req.id, async (cur) => {
        const next = { ...cur, effectStatus: "APPLIED" as const, effectError: undefined, version: cur.version + 1, updatedAt: iso() };
        return { next, result: next };
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return await store.update<P, ApprovalRequest<P>>(req.collegeId, req.id, async (cur) => {
        const next = { ...cur, effectStatus: "FAILED" as const, effectError: message.slice(0, 500), version: cur.version + 1, updatedAt: iso() };
        return { next, result: next };
      });
    }
  }

  /** A new request parked at its first actionable stage; not yet saved. */
  async function draft(ctx: C, input: SubmitInput<P>): Promise<ApprovalRequest<P>> {
    const base = {
      id: newId(), kind: kind.kind, collegeId: input.collegeId, scope: input.scope,
      requesterUid: input.requester.uid, requesterName: input.requester.name, requesterType: input.requester.type,
      payload: input.payload,
    };
    return skipUnactionable(ctx, submit(base, input.chain, scopeOf(base), input.requester, iso(), input.stageHours));
  }

  return {
    /** Creates a request and parks it at its first actionable stage. */
    async submit(ctx: C, input: SubmitInput<P>): Promise<ApprovalRequest<P>> {
      const req = await draft(ctx, input);
      await store.create(req);
      await emit("SUBMITTED", req);
      return req;
    },

    /** Several requests raised as one action: all saved, or none, and approvers are told only once they are. */
    async submitMany(ctx: C, inputs: readonly SubmitInput<P>[]): Promise<ApprovalRequest<P>[]> {
      const reqs: ApprovalRequest<P>[] = [];
      for (const input of inputs) reqs.push(await draft(ctx, input));
      await store.createMany(reqs);
      for (const req of reqs) await emit("SUBMITTED", req);
      return reqs;
    },

    /** Approves or rejects at the current stage. Only the kind's canDecide may act. */
    async decide(
      ctx: C,
      input: { collegeId: string; id: string; actor: Actor; decision: "APPROVE" | "REJECT"; remark?: string; completeAll?: boolean; expectedVersion?: number }
    ): Promise<ApprovalRequest<P>> {
      const updated = await store.update<P, ApprovalRequest<P>>(input.collegeId, input.id, async (current, tx) => {
        await authorise(ctx, current, input.actor);
        assertSameVersion(current, input.expectedVersion);
        // `completeAll`: the first approval closes the whole request - the stages above are not asked.
        const completeAll = input.decision === "APPROVE" && (input.completeAll ?? !!(await kind.completesAllOnApprove?.(ctx, current, input.actor)));
        let next = input.decision === "REJECT"
          ? reject(current, input.actor, iso(), input.remark ?? "")
          : completeAll
            ? approveAndClose(current, input.actor, iso(), input.remark)
            : approve(current, input.actor, iso(), scopeOf(current), input.remark);
        if (input.decision === "APPROVE" && next.status === "PENDING") next = await skipUnactionable(ctx, next);
        if (next.status === "APPROVED") {
          next = { ...next, effectStatus: kind.applyInTransaction || kind.afterApproved ? "PENDING" : "NONE" };
          await kind.applyInTransaction?.(tx, ctx, next, "APPROVED");
        }
        return { next, result: next };
      });
      const event: EngineEvent = updated.status === "APPROVED" ? "APPROVED" : updated.status === "REJECTED" ? "REJECTED" : "ADVANCED";
      const finished = updated.status === "APPROVED" ? await runAfter(ctx, updated, "afterApproved") : updated;
      await emit(event, finished);
      return finished;
    },

    /** The requester withdraws a pending request. */
    async cancel(ctx: C, input: { collegeId: string; id: string; actor: Actor; remark?: string }): Promise<ApprovalRequest<P>> {
      const updated = await store.update<P, ApprovalRequest<P>>(input.collegeId, input.id, async (current) => {
        if (current.requesterUid !== input.actor.uid) {
          if (!(await kind.canCancel?.(ctx, current, input.actor))) throw new ApprovalError("FORBIDDEN", "Only the person who raised a request, or an approver who oversees it, can withdraw it", 403);
          if (!input.remark?.trim()) throw new ApprovalError("REMARK_REQUIRED", "Give a reason for withdrawing this request");
        }
        const next = cancel(current, input.actor, iso(), input.remark);
        return { next, result: next };
      });
      await emit("CANCELLED", updated);
      return updated;
    },

    /** An authorised approver takes back an approved request; its effects are undone. */
    async revoke(ctx: C, input: { collegeId: string; id: string; actor: Actor; remark?: string }): Promise<ApprovalRequest<P>> {
      const updated = await store.update<P, ApprovalRequest<P>>(input.collegeId, input.id, async (current, tx) => {
        if (current.status !== "APPROVED") throw new ApprovalError("NOT_APPROVED", "Only an approved request can be revoked", 409);
        // Whoever could decide the final stage, or whoever the kind names (e.g. the department's HOD), may take the decision back.
        const last = current.chain[current.chain.length - 1];
        const allowed = (await kind.canDecide(ctx, current, last, input.actor)) || !!(await kind.canRevoke?.(ctx, current, input.actor));
        if (!allowed) throw new ApprovalError("FORBIDDEN", "Unable to revoke this request. You do not have access to it.", 403);
        const blocked = await kind.revokeBlockedReason?.(ctx, current);
        if (blocked) throw new ApprovalError("INVALID", blocked, 409);
        let next = revoke(current, input.actor, iso(), input.remark, kind.revokeReasonOptional);
        next = { ...next, effectStatus: kind.applyInTransaction || kind.afterRevoked ? "PENDING" : "NONE" };
        await kind.applyInTransaction?.(tx, ctx, next, "REVOKED");
        return { next, result: next };
      });
      const finished = await runAfter(ctx, updated, "afterRevoked");
      await emit("REVOKED", finished);
      return finished;
    },

    /**
     * Moves every request of this college whose stage deadline has passed up one level. One range query finds them;
     * each is moved in its own transaction that re-checks it is still pending and still overdue, so an approval that
     * lands at the same moment, or a second sweep, can never double-move or undo a decision. Returns the ids moved.
     */
    async escalateOverdue(ctx: C, input: { collegeId: string; limit?: number }): Promise<string[]> {
      const nowIso = iso();
      const due = await store.listOverdue<P>(input.collegeId, kind.kind, nowIso, input.limit ?? 100);
      const moved: string[] = [];
      for (const req of due) {
        try {
          const updated = await store.update<P, ApprovalRequest<P>>(input.collegeId, req.id, async (current) => {
            let next = escalate(current, SYSTEM, iso(), scopeOf(current));
            next = await skipUnactionable(ctx, next);
            return { next, result: next };
          });
          moved.push(req.id);
          await emit("ESCALATED", updated);
        } catch (err) {
          // Decided, withdrawn or moved by someone else in the meantime - nothing to do.
          if (!(err instanceof ApprovalError)) throw err;
        }
      }
      return moved;
    },

    /** Retries (at most `limit`) requests whose after-commit step failed or was interrupted. Returns how many were retried. */
    async retryFailedEffects(ctx: C, input: { collegeId: string; limit?: number }): Promise<number> {
      const failed = await store.listEffectFailed<P>(input.collegeId, kind.kind, input.limit ?? 20, deps.now?.().getTime());
      for (const req of failed) await this.retryEffects(ctx, { collegeId: input.collegeId, id: req.id });
      return failed.length;
    },

    /** Runs the after-commit effects of a request that are still PENDING or FAILED (idempotent by contract). */
    async retryEffects(ctx: C, input: { collegeId: string; id: string }): Promise<ApprovalRequest<P>> {
      const req = await store.get<P>(input.collegeId, input.id);
      if (!req) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
      if (req.effectStatus !== "FAILED" && req.effectStatus !== "PENDING") return req;
      if (req.status === "APPROVED") return runAfter(ctx, req, "afterApproved");
      if (req.status === "REVOKED") return runAfter(ctx, req, "afterRevoked");
      if (req.status === "CANCELLED") return runAfter(ctx, req, "afterCancelled");
      return req;
    },
  };
}

export type ApprovalEngine<P, C, Tx = unknown> = ReturnType<typeof createApprovalEngine<P, C, Tx>>;
