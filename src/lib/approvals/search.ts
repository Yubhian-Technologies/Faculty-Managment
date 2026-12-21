import type { ApprovalRequest, RequestStatus } from "./types";

// The "Specification" side of the approvals store: a filter is DATA (field, operator, value), built by the kind, and the
// store turns it into ONE indexed query per chunk. Nothing here loads rows to filter them afterwards - a store that
// cannot answer a spec from an index must fail loudly, never fall back to fetch-all.

export type SearchOp = "==" | "in" | "array-contains" | "array-contains-any";

export interface SearchFilter {
  /** Dot path inside the stored request, e.g. "scope" or "payload.ownerDepartment". */
  field: string;
  op: SearchOp;
  value: string | number | readonly string[];
}

export interface SearchSpec {
  kind: string;
  filters: readonly SearchFilter[];
  /** Optional single status; an equality filter, so it stays one index. */
  status?: RequestStatus;
}

export interface SearchOptions {
  limit?: number;
  /** Cursor: only requests created before this ISO instant. */
  before?: string;
}

export interface SearchPage<P> {
  items: ApprovalRequest<P>[];
  /** Pass as `before` for the next page; null when this is the last page. */
  nextBefore: string | null;
}

export const SEARCH_DEFAULT_LIMIT = 50;
export const SEARCH_MAX_LIMIT = 100;
/** Firestore accepts at most 30 values in one `in` / `array-contains-any`. */
export const SEARCH_CHUNK = 30;

const isMulti = (f: SearchFilter) => f.op === "in" || f.op === "array-contains-any";

/** Rejects specs no single index could serve, before any read happens. */
export function validateSpec(spec: SearchSpec): void {
  const multi = spec.filters.filter(isMulti);
  if (multi.length > 1) throw new Error("A search can have only one multi-value filter (in / array-contains-any).");
  if (spec.filters.some((f) => f.op === "array-contains") && multi.some((f) => f.op === "array-contains-any")) {
    throw new Error("array-contains cannot be combined with array-contains-any.");
  }
  for (const f of multi) if (!Array.isArray(f.value)) throw new Error(`Filter ${f.field} needs a list of values.`);
}

/** The filters of one chunk of the multi-value filter (or the filters as they are, when there is none). */
export function chunkFilters(spec: SearchSpec): SearchFilter[][] {
  validateSpec(spec);
  const idx = spec.filters.findIndex(isMulti);
  if (idx < 0) return [[...spec.filters]];
  const f = spec.filters[idx];
  const values = f.value as readonly string[];
  if (values.length === 0) return [];
  const out: SearchFilter[][] = [];
  for (let i = 0; i < values.length; i += SEARCH_CHUNK) {
    const part = values.slice(i, i + SEARCH_CHUNK);
    const replaced: SearchFilter = part.length === 1 && f.op === "in" ? { field: f.field, op: "==", value: part[0] } : { field: f.field, op: f.op, value: part };
    out.push(spec.filters.map((x, j) => (j === idx ? replaced : x)));
  }
  return out;
}

export const clampLimit = (n: number | undefined) => Math.max(1, Math.min(n ?? SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT));

/** Merges the newest-first results of several chunks into one page. */
export function mergePage<P>(parts: ApprovalRequest<P>[][], limit: number): SearchPage<P> {
  const seen = new Set<string>();
  const all = parts.flat().filter((r) => !seen.has(r.id) && !!seen.add(r.id))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
  const items = all.slice(0, limit);
  return { items, nextBefore: all.length > limit ? items[items.length - 1].createdAt : null };
}

/** Reads a dot path from a stored request. */
export function valueAt(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}
