// Firestore read counter, OFF unless FIRESTORE_READ_LOG=1 (then zero cost beyond a counter per read call).
//
// Why: Firestore bills per document read and the Firebase console shows only a total. With this on, every server
// instance counts the documents each API route reads and logs the totals about once a minute as
//   [firestore-reads] {"windowSec":60,"total":123456,"routes":[["GET /api/college/hod/dashboard",{"calls":40,"reads":52000}],...]}
// Sum those lines in the Vercel logs (filter "[firestore-reads]") over a school day to see which routes cost most.
// Counting never changes what a read returns; any failure while counting is swallowed.

type Bucket = { calls: number; reads: number };
const MAX_ROUTES = 60;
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
  let total = 0;
  let since = now();
  function flush() {
    if (total === 0) { since = now(); return; }
    const routes = [...buckets.entries()].sort((a, b) => b[1].reads - a[1].reads).slice(0, MAX_ROUTES);
    log(`[firestore-reads] ${JSON.stringify({ windowSec: Math.round((now() - since) / 1000), total, routes })}`);
    buckets = new Map();
    total = 0;
    since = now();
  }
  return {
    add(route: string, reads: number) {
      const b = buckets.get(route) ?? { calls: 0, reads: 0 };
      b.calls += 1;
      b.reads += reads;
      buckets.set(route, b);
      total += reads;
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
/** Wraps proto[name] so every call's result is counted. Idempotent. */
export function wrapCounted(proto: Record<string, unknown>, name: string, record: (reads: number) => void): void {
  const orig = proto[name] as (Fn & { __counted?: boolean }) | undefined;
  if (typeof orig !== "function" || orig.__counted) return;
  const wrapped: Fn & { __counted?: boolean } = function (this: unknown, ...args: unknown[]) {
    const out = orig.apply(this, args) as { then?: Fn } | undefined;
    if (out && typeof out.then === "function") {
      (out as Promise<unknown>).then((r) => { try { record(readsOf(r)); } catch { /* counting never affects a read */ } }, () => undefined);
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
    const record = (reads: number) => { void currentRoute().then((route) => counter.add(route, reads)); };
    wrapCounted(Query.prototype as unknown as Record<string, unknown>, "get", record);
    wrapCounted(DocumentReference.prototype as unknown as Record<string, unknown>, "get", record);
    wrapCounted(Firestore.prototype as unknown as Record<string, unknown>, "getAll", record);
    wrapCounted(Transaction.prototype as unknown as Record<string, unknown>, "get", record);
    wrapCounted(Transaction.prototype as unknown as Record<string, unknown>, "getAll", record);
  } catch (err) {
    console.error("[firestore-reads] could not install the counter", err);
  }
}
