import type { Firestore, Query, Transaction } from "firebase-admin/firestore";
import { ApprovalError, isEffectStuck } from "./types";
import type { ApprovalRequest } from "./types";
import type { ApprovalStore, ListOptions } from "./ports";
import { chunkFilters, clampLimit, mergePage, valueAt, type SearchSpec, type SearchOptions } from "./search";

// Firestore adapter for ApprovalStore.
//
//   colleges/{collegeId}/approvalRequests/{requestId}      (all kinds share it)
//
// Three read paths, each one equality filter on a denormalised field plus a
// newest-first order, so each needs one composite index (see
// firestore.indexes.json): (kind, pendingKey, createdAt), (kind, requesterUid,
// createdAt), (kind, scope, createdAt). Indexes are deployed by hand in this
// repo, so every listing degrades gracefully if one is missing: it falls back
// to the same query without the ordering and sorts in memory (correct, just
// not scalable) instead of failing the page.
//
// Timestamps are stored as ISO-8601 strings: they sort lexicographically in
// time order, and keep the document free of Firestore-specific types, so the
// same shape works for any store implementation.

const FAILED_PRECONDITION = 9;
const DEFAULT_LIMIT = 100;
const IN_LIMIT = 30; // Firestore `in` accepts at most 30 values

export const APPROVAL_COLLECTION = "approvalRequests";

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection(APPROVAL_COLLECTION);

/** Firestore rejects `undefined`; a JSON round-trip drops those keys (all fields here are JSON-safe). */
const clean = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const byNewest = (a: ApprovalRequest, b: ApprovalRequest) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1;

export function createFirestoreStore(db: Firestore): ApprovalStore<Transaction> {
  async function run<P>(
    ordered: () => Query, unordered: () => Query, opts: ListOptions | undefined
  ): Promise<ApprovalRequest<P>[]> {
    const limit = opts?.limit ?? DEFAULT_LIMIT;
    try {
      let q = ordered().orderBy("createdAt", "desc");
      if (opts?.before) q = q.startAfter(opts.before);
      const snap = await q.limit(limit).get();
      return snap.docs.map((d) => d.data() as ApprovalRequest<P>);
    } catch (err) {
      if ((err as { code?: number }).code !== FAILED_PRECONDITION) throw err;
      console.warn("[approvals] composite index missing - falling back to an in-memory sort. Deploy firestore.indexes.json.");
      const snap = await unordered().limit(1000).get();
      return snap.docs
        .map((d) => d.data() as ApprovalRequest<P>)
        .filter((r) => !opts?.before || r.createdAt < opts.before)
        .sort(byNewest)
        .slice(0, limit);
    }
  }

  /** Runs one query per chunk of `values` (Firestore's `in` limit) and merges newest-first. */
  async function listIn<P>(
    collegeId: string, kind: string, field: string, values: readonly string[], opts: ListOptions | undefined
  ): Promise<ApprovalRequest<P>[]> {
    if (values.length === 0) return [];
    const chunks: string[][] = [];
    for (let i = 0; i < values.length; i += IN_LIMIT) chunks.push(values.slice(i, i + IN_LIMIT) as string[]);
    const parts = await Promise.all(chunks.map((chunk) => {
      const base = () => col(db, collegeId).where("kind", "==", kind).where(field, chunk.length === 1 ? "==" : "in", chunk.length === 1 ? chunk[0] : chunk);
      return run<P>(base, base, opts);
    }));
    return parts.flat().sort(byNewest as (a: ApprovalRequest<P>, b: ApprovalRequest<P>) => number).slice(0, opts?.limit ?? DEFAULT_LIMIT);
  }

  /**
   * The other approvers of an "either / or" step. Only requests waiting right now carry `altPendingKeys`, so the result is
   * small: the query is that one field alone (always auto-indexed, nothing to deploy) and the rest is matched here.
   */
  async function searchAlternates<P>(collegeId: string, spec: SearchSpec, filters: ReturnType<typeof chunkFilters>[number], limit: number, before?: string) {
    const alt = filters.find((f) => f.field === "altPendingKeys")!;
    const rest = filters.filter((f) => f !== alt); // equality filters only (the array is the one multi-value filter)
    const snap = await col(db, collegeId).where(alt.field, alt.op, alt.value as never).get();
    return snap.docs.map((d) => d.data() as ApprovalRequest<P>)
      .filter((r) => r.kind === spec.kind && (!spec.status || r.status === spec.status) && (!before || r.createdAt < before)
        && rest.every((f) => valueAt(r, f.field) === f.value))
      .sort(byNewest as (a: ApprovalRequest<P>, b: ApprovalRequest<P>) => number)
      .slice(0, limit + 1);
  }

  /** One chunk of a spec = one indexed query. A missing index is an error to deploy, never a reason to read everything. */
  async function searchChunk<P>(collegeId: string, spec: SearchSpec, filters: ReturnType<typeof chunkFilters>[number], limit: number, before?: string) {
    if (filters.some((f) => f.field === "altPendingKeys")) return searchAlternates<P>(collegeId, spec, filters, limit, before);
    let q: Query = col(db, collegeId).where("kind", "==", spec.kind);
    if (spec.status) q = q.where("status", "==", spec.status);
    for (const f of filters) q = q.where(f.field, f.op, f.value as never);
    q = q.orderBy("createdAt", "desc");
    if (before) q = q.startAfter(before);
    try {
      return (await q.limit(limit + 1).get()).docs.map((d) => d.data() as ApprovalRequest<P>);
    } catch (err) {
      if ((err as { code?: number }).code === FAILED_PRECONDITION) {
        console.error("[approvals] search needs a composite index - deploy firestore.indexes.json:", spec.filters.map((f) => f.field).join(", "));
        throw new ApprovalError("INVALID", "This list is not ready yet. Ask the administrator to deploy the latest database indexes.", 503);
      }
      throw err;
    }
  }

  return {
    async search<P>(collegeId: string, spec: SearchSpec, opts?: SearchOptions) {
      const limit = clampLimit(opts?.limit);
      const parts = await Promise.all(chunkFilters(spec).map((filters) => searchChunk<P>(collegeId, spec, filters, limit, opts?.before)));
      return mergePage(parts, limit);
    },

    async create(req) {
      try {
        await col(db, req.collegeId).doc(req.id).create(clean(req));
      } catch (err) {
        if ((err as { code?: number }).code === 6) throw new ApprovalError("CONFLICT", "Request already exists", 409); // ALREADY_EXISTS
        throw err;
      }
    },

    async createMany(reqs) {
      const batch = db.batch();
      for (const req of reqs) batch.create(col(db, req.collegeId).doc(req.id), clean(req));
      try {
        await batch.commit();
      } catch (err) {
        if ((err as { code?: number }).code === 6) throw new ApprovalError("CONFLICT", "Request already exists", 409); // ALREADY_EXISTS
        throw err;
      }
    },

    async get<P>(collegeId: string, id: string) {
      const snap = await col(db, collegeId).doc(id).get();
      return snap.exists ? (snap.data() as ApprovalRequest<P>) : null;
    },

    async update<P, R>(
      collegeId: string, id: string,
      fn: (current: ApprovalRequest<P>, tx: Transaction) => Promise<{ next: ApprovalRequest<P>; result: R }>
    ): Promise<R> {
      const ref = col(db, collegeId).doc(id);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
        const { next, result } = await fn(snap.data() as ApprovalRequest<P>, tx);
        tx.set(ref, clean(next));
        return result;
      });
    },

    // Single-field range on `escalateAt` (auto-indexed): documents without the field - finished requests, stages with
    // no time limit - are never matched, so the sweep reads only requests that really are overdue.
    async listOverdue<P>(collegeId: string, kind: string, nowIso: string, limit: number) {
      const keep = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.map((d) => d.data() as ApprovalRequest<P>).filter((r) => r.kind === kind && r.status === "PENDING");
      try {
        // Needs the (kind, escalateAt) index: only THIS kind's overdue requests count against the limit.
        return keep((await col(db, collegeId).where("kind", "==", kind).where("escalateAt", "<=", nowIso).orderBy("escalateAt").limit(limit).get()).docs);
      } catch (err) {
        if ((err as { code?: number }).code !== FAILED_PRECONDITION) throw err;
        console.warn("[approvals] listOverdue needs the (kind, escalateAt) index - using the single-field query. Deploy firestore.indexes.json.");
        return keep((await col(db, collegeId).where("escalateAt", "<=", nowIso).orderBy("escalateAt").limit(limit).get()).docs);
      }
    },

    async listEffectFailed<P>(collegeId: string, kind: string, limit: number, nowMs: number = Date.now()) {
      // Two equality filters each: answered by the single-field indexes, no composite index. PENDING normally lasts
      // seconds, so reading those and keeping the old ones is a handful of documents at most.
      const of = async (status: "FAILED" | "PENDING") =>
        (await col(db, collegeId).where("kind", "==", kind).where("effectStatus", "==", status).limit(limit).get()).docs.map((d) => d.data() as ApprovalRequest<P>);
      const [failed, pending] = await Promise.all([of("FAILED"), of("PENDING")]);
      return [...failed, ...pending.filter((r) => isEffectStuck(r, nowMs))].slice(0, limit);
    },

    listByPendingKeys: (collegeId, kind, keys, opts) => listIn(collegeId, kind, "pendingKey", keys, opts),
    listByScope: (collegeId, kind, scopes, opts) => listIn(collegeId, kind, "scope", scopes, opts),
    listByRequester: (collegeId, kind, requesterUid, opts) => listIn(collegeId, kind, "requesterUid", [requesterUid], opts),
  };
}
