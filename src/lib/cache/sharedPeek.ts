import { createHash } from "node:crypto";
import { after } from "next/server";
import { sharedGet, sharedSet } from "@/lib/cache/sharedCache";

// A look at, and a guarded write to, the fleet-wide cache (Vercel Runtime Cache) for a caller that has its own way to read the data
// when nobody has stored it (student/me/today, the weekly timetable page). `sharedCached` loads and stores; these never load.
//
// LOOKUP (`sharedPeek`): null for a miss, an expired entry, an entry the caller rejects (`accept`), an error, a timeout, an open
// breaker, and anywhere off Vercel - the caller cannot tell these apart and does not need to: all mean "read it yourself".
//   - In-flight lookups of one key are shared: any number of concurrent callers cost one Runtime Cache request. An entry leaves the
//     in-flight map the moment its lookup settles, and a lookup never rejects, so nothing stays cached or unhandled.
//   - A lookup that takes longer than `timeoutMs` (250 ms) stops being waited for (the Vercel client itself aborts it at 500 ms) and
//     opens a 5-second circuit breaker for that cache NAMESPACE (the key up to its first "|"); while open, lookups and stores of that
//     namespace are skipped (null / not stored) and a memoized value is still served. After the cooldown the next lookup is the trial.
//   - A valid value is remembered per server instance for `localMs` (10 s), so a busy instance does not call the Runtime Cache, and
//     parse a large JSON value, for every request. Callers must treat the value as read-only (copy before changing).
//
// STORE (`storeInBackground`): never awaited by the request. The value is measured first and skipped above 1.5 MB (the Runtime Cache
// refuses 2 MB; the key is then not measured or attempted again for a minute) and skipped while the breaker is open. The write itself
// is started inside Next's supported `after()` callback, so the platform keeps the function running until it settles; `after()` throws
// when there is no request scope or no `waitUntil` (next dev / next start, a unit test) - then the write is skipped and nothing is
// started. A failed write is swallowed (twice: inside the callback, and by Next): the response never depends on it.
// The item's label in Vercel's observability is `namespace#<8 hex of the key's SHA-1>` (`observabilityName`), not the key, so no
// college or section id is shown there; the key itself is unchanged.

export const PEEK_TIMEOUT_MS = 250;
export const PEEK_LOCAL_MS = 10_000;
export const BREAKER_COOLDOWN_MS = 5_000;
export const MAX_STORE_BYTES = 1_500_000;
const OVERSIZE_MEMORY_MS = 60_000;
const MAP_MAX = 200;

/** "sectionToday|c1|secA|WED" -> "sectionToday": one breaker per kind of cached data. */
export const namespaceOf = (key: string): string => { const i = key.indexOf("|"); return i < 0 ? key : key.slice(0, i); };

const memo = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const breakerUntil = new Map<string, number>();
const oversizeUntil = new Map<string, number>();

export const isPeekBreakerOpen = (namespace: string): boolean => (breakerUntil.get(namespace) ?? 0) > Date.now();
const openBreaker = (namespace: string) => { breakerUntil.set(namespace, Date.now() + BREAKER_COOLDOWN_MS); };

/** A value remembered by this instance and still within `localMs`, or null. */
export function peekMemo<T>(key: string, localMs = PEEK_LOCAL_MS): T | null {
  const hit = memo.get(key);
  return hit && Date.now() - hit.at < localMs ? (hit.value as T) : null;
}

/** Remembers a value this instance has just loaded itself, so its next requests within `localMs` do not look it up again. */
export function rememberPeek(key: string, value: unknown): void {
  if (memo.size >= MAP_MAX) memo.clear();
  memo.set(key, { at: Date.now(), value });
}

/** Drops this instance's memory of a key (a writer that has just changed the data: its own next lookup must go to the cache). */
export function forgetPeek(key: string): void { memo.delete(key); }

/** Drops this instance's memory of every key of a namespace. */
export function forgetPeekNamespace(namespace: string): void {
  for (const key of memo.keys()) if (namespaceOf(key) === namespace) memo.delete(key);
}

/** One lookup per key at a time. Never rejects; a timeout resolves null and opens the namespace's breaker. */
function lookup(key: string, timeoutMs: number): Promise<unknown> {
  const running = inflight.get(key);
  if (running) return running;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const self: { p?: Promise<unknown> } = {}; // the in-flight entry, readable from inside its own `finally`
  const p: Promise<unknown> = self.p = (async () => {
    try {
      const got = Promise.resolve().then(() => sharedGet<unknown>(key)).catch(() => null);
      const clock = new Promise<null>((resolve) => { timer = setTimeout(() => { timedOut = true; resolve(null); }, timeoutMs); });
      return await Promise.race([got, clock]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      if (timedOut) openBreaker(namespaceOf(key));
      if (self.p && inflight.get(key) === self.p) inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

export async function sharedPeek<T>(
  key: string,
  opts: { accept?: (value: unknown) => boolean; timeoutMs?: number; localMs?: number } = {},
): Promise<T | null> {
  const remembered = peekMemo<T>(key, opts.localMs);
  if (remembered !== null) return remembered;
  if (!inflight.has(key) && isPeekBreakerOpen(namespaceOf(key))) return null;
  const value = await lookup(key, opts.timeoutMs ?? PEEK_TIMEOUT_MS);
  if (value === null || value === undefined) return null;
  let ok = false;
  try { ok = opts.accept ? opts.accept(value) : true; } catch { ok = false; }
  if (!ok) return null;
  rememberPeek(key, value);
  return value as T;
}

export type StoreOutcome = "stored" | "skipped-oversize" | "skipped-breaker" | "skipped-no-background";

/** The label Vercel's observability shows for an item: `sectionToday#9a41c7d2`. Deterministic, so one item keeps one label; reveals no id. */
export const observabilityName = (key: string): string => `${namespaceOf(key)}#${createHash("sha1").update(key).digest("hex").slice(0, 8)}`;

/** Writes `value` for the whole fleet in the background (see the header). Returns at once; never throws. */
export function storeInBackground(key: string, value: unknown, ttlMs: number, tags: string[] = []): StoreOutcome {
  try {
    if ((oversizeUntil.get(key) ?? 0) > Date.now()) return "skipped-oversize";
    if (isPeekBreakerOpen(namespaceOf(key))) return "skipped-breaker";
    const bytes = Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
    if (bytes > MAX_STORE_BYTES) {
      if (oversizeUntil.size >= MAP_MAX) oversizeUntil.clear();
      oversizeUntil.set(key, Date.now() + OVERSIZE_MEMORY_MS);
      return "skipped-oversize";
    }
    const name = observabilityName(key);
    try {
      // Registration is the availability check: after() throws outside a request scope or without waitUntil, and then nothing was started.
      after(async () => {
        try { await sharedSet(key, value, ttlMs, tags, name); } catch { /* the next request reads again */ }
      });
    } catch {
      return "skipped-no-background";
    }
    return "stored";
  } catch {
    return "skipped-no-background";
  }
}
