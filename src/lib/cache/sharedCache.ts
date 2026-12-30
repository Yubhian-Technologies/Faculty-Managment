import { getCache } from "@vercel/functions";
import { cachedValue } from "@/lib/firestore/sharedReads";

// A cache that every server instance shares (Vercel Runtime Cache). The per-instance caches elsewhere in the app are
// rebuilt by each new instance, so a roster that is read whole (the Sections count, the HOD / Principal students overview,
// the Counselling mentors list) was re-read once per instance per TTL - in December 2026 about half of all Firestore reads.
//
// Only on Vercel: locally and under tests there is no Runtime Cache, every call here is a plain pass-through and the old
// per-instance behaviour is unchanged. Values must be plain JSON (no Map / Date / Timestamp). A failing cache never fails a
// request: it is skipped and the data is read as before.

const onVercel = () => process.env.VERCEL === "1" && !process.env.VITEST;
let runtime: ReturnType<typeof getCache> | null = null;
const rc = () => (onVercel() ? (runtime ??= getCache({ namespace: "fms" })) : null);

/** The value another instance (or this one) stored under `key`, or null. */
export async function sharedGet<T>(key: string): Promise<T | null> {
  const c = rc();
  if (!c) return null;
  try { return ((await c.get(key)) as T | null) ?? null; } catch { return null; }
}

/**
 * Stores a plain-JSON value for `ttlMs`; `tags` let a write expire it for every instance (expireSharedTags).
 * `name` is only the label Vercel's observability shows for the item (default: the key's first 80 characters); it never changes the key.
 */
export async function sharedSet(key: string, value: unknown, ttlMs: number, tags: string[] = [], name?: string): Promise<void> {
  const c = rc();
  if (!c) return;
  try { await c.set(key, value, { ttl: Math.max(1, Math.ceil(ttlMs / 1000)), tags, name: name ?? key.slice(0, 80) }); } catch { /* the next request reads again */ }
}

/** Expires everything stored with these tags, in every instance. Safe to call without awaiting. */
export function expireSharedTags(tags: string[]): void {
  const c = rc();
  if (!c || tags.length === 0) return;
  c.expireTag(tags).catch(() => undefined);
}

/**
 * Like expireSharedTags, but waits (at most `timeoutMs`) until the cache has taken the expiry - for a write whose own
 * response is followed at once by a re-read that must not see the old copy. Never throws.
 */
export async function expireSharedTagsNow(tags: string[], timeoutMs = 1_500): Promise<void> {
  const c = rc();
  if (!c || tags.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([c.expireTag(tags), new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
  } catch { /* the entry still ends at its TTL */ } finally { if (timer) clearTimeout(timer); }
}

// This instance keeps its own copy only this long, so a tag expiry reaches every instance quickly.
const LOCAL_MS = 10_000;

/**
 * `load()`'s result, read once per `ttlMs` for the whole fleet instead of once per instance. Requests that arrive while
 * it loads share the read. Only for data shown to people: a write must always decide on a fresh read.
 *
 * `localMs` is how long THIS instance also keeps its own copy in front of the shared one (default 10 s). Pass 0 when the
 * caller already has its own cache, or must show a change right after a write: then only the shared copy is used, and
 * expireSharedTags makes the next read fresh.
 */
export function sharedCached<T>(key: string, ttlMs: number, load: () => Promise<T>, tags: string[] = [], opts: { localMs?: number } = {}): Promise<T> {
  const localMs = opts.localMs ?? LOCAL_MS;
  if (!rc()) return localMs === 0 ? load() : cachedValue(key, ttlMs, load);
  const fromShared = async () => {
    const hit = await sharedGet<T>(key);
    if (hit !== null) return hit;
    const value = await load();
    void sharedSet(key, value, ttlMs, tags);
    return value;
  };
  return localMs === 0 ? fromShared() : cachedValue(`shared|${key}`, Math.min(ttlMs, localMs), fromShared);
}
