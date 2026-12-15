// Firestore read counter, OFF unless FIRESTORE_READ_LOG=1 (then zero cost beyond a counter per read call).
//
// Why: Firestore bills per document read and the Firebase console shows only a total. With this on, every server
// instance counts the documents each API route reads and logs the totals about once a minute as
//   [firestore-reads] {"windowSec":60,"total":123456,"routes":[["GET /api/college/hod/dashboard",{"calls":40,"reads":52000}],...]}
// Sum those lines in the Vercel logs (filter "[firestore-reads]") over a school day to see which routes cost most.
// Counting never changes what a read returns; any failure while counting is swallowed.
// Each line also says WHICH collections the reads were (collection id only - never a document id, path or value):
//   byCollection      = [[collection, reads] ...]               every route together, top 40
//   routeCollections  = [[route, { collection: reads }] ...]    the 30 routes that read most, their top 8 collections
// so "which route reads timetableSlots, and how much" is a measurement, not an estimate. Old readers of the line (routes only) are unaffected.

type Bucket = { calls: number; reads: number };
/** One counted read, split by collection: [[collection id, documents read], ...]. */
export type CollectionParts = [string, number][];
const MAX_ROUTES = 60;
const MAX_COLLECTIONS_TOTAL = 40;
const MAX_COLLECTION_ROUTES = 30;
const MAX_COLLECTIONS_PER_ROUTE = 8;
const FLUSH_MS = 60_000;
const FLUSH_READS = 50_000;

// A document id has a digit or a capital letter in it; a long route name made of lower-case words ("student-attendance",
// "adjustment-requests") is a route, and stays readable in the log.
const isIdSegment = (seg: string) => /^\d+$/.test(seg) || (/^[A-Za-z0-9_-]{15,}$/.test(seg) && /[A-Z0-9]/.test(seg));

/** "GET" + "/api/college/students/AbC123xyz456QwErTy78/lifecycle" -> "GET /api/college/students/:id/lifecycle". */
export function routeKeyOf(method: string | null | undefined, path: string | null | undefined): string {
  if (!path) return "(not an API request)";
  const clean = path.split("?")[0].split("/").map((seg) => (isIdSegment(seg) ? ":id" : seg)).join("/");
  return `${(method || "GET").toUpperCase()} ${clean}`;
}

export function makeCounter(log: (line: string) => void = console.log, now: () => number = Date.now) {
  let buckets = new Map<string, Bucket>();
  let byRouteCollection = new Map<string, Map<string, number>>();
  let byCollection = new Map<string, number>();
  let total = 0;
  let since = now();
  function flush() {
    if (total === 0) { since = now(); return; }
    const routes = [...buckets.entries()].sort((a, b) => b[1].reads - a[1].reads).slice(0, MAX_ROUTES);
    const collections = [...byCollection.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_COLLECTIONS_TOTAL);
    const routeCollections = routes.slice(0, MAX_COLLECTION_ROUTES).map(([route]) => [
      route,
      Object.fromEntries([...(byRouteCollection.get(route) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_COLLECTIONS_PER_ROUTE)),
    ] as const);
    log(`[firestore-reads] ${JSON.stringify({ windowSec: Math.round((now() - since) / 1000), total, routes, byCollection: collections, routeCollections })}`);
    buckets = new Map();
    byRouteCollection = new Map();
    byCollection = new Map();
    total = 0;
    since = now();
  }
  return {
    add(route: string, reads: number, parts?: CollectionParts) {
      const b = buckets.get(route) ?? { calls: 0, reads: 0 };
      b.calls += 1;
      b.reads += reads;
      buckets.set(route, b);
      total += reads;
      if (parts && parts.length > 0) {
        const perRoute = byRouteCollection.get(route) ?? new Map<string, number>();
        for (const [collection, n] of parts) {
          perRoute.set(collection, (perRoute.get(collection) ?? 0) + n);
          byCollection.set(collection, (byCollection.get(collection) ?? 0) + n);
        }
        byRouteCollection.set(route, perRoute);
      }
      if (now() - since >= FLUSH_MS || total >= FLUSH_READS) flush();
    },
    flush,
  };
}

const counter = makeCounter();

async function currentRoute(): Promise<string> {
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    return routeKeyOf(h.get("x-fms-method"), h.get("x-fms-path"));
  } catch {
    return "(outside a request)";
  }
}

/** Documents a read returned: a snapshot of one document, of a query, or the list of a getAll. Minimum one read. */
export function readsOf(result: unknown): number {
  if (Array.isArray(result)) return Math.max(1, result.length);
  const size = (result as { size?: unknown } | null)?.size;
  return typeof size === "number" ? Math.max(1, size) : 1;
}

type Fn = (...args: unknown[]) => unknown;

/** The collection a Query, CollectionReference or DocumentReference belongs to - its id only (a collection-group query is "group:<id>"). */
export function collectionLabelOf(x: unknown): string {
  try {
    const q = (x as { _queryOptions?: { collectionId?: string; allDescendants?: boolean } } | null)?._queryOptions;
    if (q?.collectionId) return q.allDescendants ? `group:${q.collectionId}` : q.collectionId;
    const parentId = (x as { parent?: { id?: string } } | null)?.parent?.id;
    if (parentId) return parentId;
  } catch { /* counting never affects a read */ }
  return "?";
}

/** Splits one read by collection. `get`: the query / document it was called on (or, on a transaction, its first argument). `getAll`: one read per reference. */
export function collectionPartsOf(name: string, self: unknown, args: unknown[], reads: number): CollectionParts {
  if (name === "getAll") {
    const per = new Map<string, number>();
    for (const a of args) if ((a as { parent?: unknown } | null)?.parent) per.set(collectionLabelOf(a), (per.get(collectionLabelOf(a)) ?? 0) + 1);
    return per.size > 0 ? [...per.entries()] : [["?", reads]];
  }
  // Query.get / DocumentReference.get are called ON the thing read; Transaction.get is called with it as the first argument.
  const isReadable = (x: unknown) => !!x && ((x as { _queryOptions?: unknown })._queryOptions !== undefined || (x as { parent?: unknown }).parent !== undefined);
  const target = isReadable(self) ? self : args[0];
  return [[collectionLabelOf(target), reads]];
}

/** Wraps proto[name] so every call's result is counted. Idempotent. `parts` (optional) says which collections the reads were. */
export function wrapCounted(
  proto: Record<string, unknown>, name: string, record: (reads: number, parts?: CollectionParts) => void,
  parts?: (self: unknown, args: unknown[], reads: number) => CollectionParts,
): void {
  const orig = proto[name] as (Fn & { __counted?: boolean }) | undefined;
  if (typeof orig !== "function" || orig.__counted) return;
  const wrapped: Fn & { __counted?: boolean } = function (this: unknown, ...args: unknown[]) {
    const out = orig.apply(this, args) as { then?: Fn } | undefined;
    if (out && typeof out.then === "function") {
      (out as Promise<unknown>).then((r) => {
        try {
          const reads = readsOf(r);
          let split: CollectionParts | undefined;
          try { split = parts?.(this, args, reads); } catch { split = undefined; }
          record(reads, split);
        } catch { /* counting never affects a read */ }
      }, () => undefined);
    }
    return out;
  };
  wrapped.__counted = true;
  proto[name] = wrapped;
}

let installed = false;
export async function installReadCounter(): Promise<void> {
  if (installed || process.env.FIRESTORE_READ_LOG !== "1") return;
  installed = true;
  try {
    const { Query, DocumentReference, Firestore, Transaction } = await import("firebase-admin/firestore");
    const record = (reads: number, parts?: CollectionParts) => { void currentRoute().then((route) => counter.add(route, reads, parts)); };
    const split = (name: string) => (self: unknown, args: unknown[], reads: number) => collectionPartsOf(name, self, args, reads);
    wrapCounted(Query.prototype as unknown as Record<string, unknown>, "get", record, split("get"));
    wrapCounted(DocumentReference.prototype as unknown as Record<string, unknown>, "get", record, split("get"));
    wrapCounted(Firestore.prototype as unknown as Record<string, unknown>, "getAll", record, split("getAll"));
    wrapCounted(Transaction.prototype as unknown as Record<string, unknown>, "get", record, split("get"));
    wrapCounted(Transaction.prototype as unknown as Record<string, unknown>, "getAll", record, split("getAll"));
  } catch (err) {
    console.error("[firestore-reads] could not install the counter", err);
  }
}
