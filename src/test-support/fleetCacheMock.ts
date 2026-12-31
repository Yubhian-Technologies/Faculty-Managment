import type * as SharedCache from "@/lib/cache/sharedCache";

// A stand-in for the fleet-wide cache (Vercel's Runtime Cache) in tests. A test file keeps one `cacheMode` object
// (created with vi.hoisted) and mocks "@/lib/cache/sharedCache" with `fleetCacheModule(actual, cacheMode)`:
//   real    - sharedCached is the real per-instance copy (one per `generation`, i.e. per simulated server instance); no shared store
//   json    - a shared store between "instances" that keeps JSON (a Timestamp comes back as { _seconds, _nanoseconds }) with expiry
//   fail    - the cache never has anything and never stores (every read goes to Firestore)
//   garbage - every lookup answers with an unusable value
//   throws  - every lookup and store throws
//   hang    - every lookup / store never answers (sharedCached loads directly)
// `gets` / `sets` / `keys` / `tags` record what was asked, for assertions.

export type CacheModeName = "real" | "json" | "fail" | "garbage" | "throws" | "hang";
export interface CacheMode {
  mode: CacheModeName;
  generation: number;
  store: Map<string, { exp: number; json: string; tags?: string[] }>;
  gets: string[];
  sets: string[];
  keys: string[];
  tags: string[][];
  /** Stores of keys starting with one of these are silently dropped (to measure a variant without that cache entry). */
  dropSets?: string[];
    /** Tasks handed to Next's after(): run by settleBackground, i.e. after the response, as the platform would. */
  background?: unknown[];
  /** after() throws, as it does outside a request scope or without waitUntil (next dev / next start). */
  afterUnavailable?: boolean;
  /** Lookups and stores of keys starting with one of these never answer, whatever the mode (to break ONE cache namespace). */
  hangPrefixes?: string[];
  /** Tags passed to expireSharedTags, in order. */
  expired?: string[];
}

export function fleetCacheModule(actual: typeof SharedCache, m: CacheMode): typeof SharedCache {
  const get = async (key: string) => {
    m.gets.push(key);
    if (m.hangPrefixes?.some((prefix) => key.startsWith(prefix))) return new Promise<never>(() => undefined);
    switch (m.mode) {
      case "json": {
        const hit = m.store.get(key);
        return hit && hit.exp > Date.now() ? JSON.parse(hit.json) : null;
      }
      case "garbage": return { v: 0, junk: true };
      case "throws": throw new Error("cache unavailable");
      case "hang": return new Promise<never>(() => undefined);
      default: return null;
    }
  };
  const set = async (key: string, value: unknown, ttlMs: number, tags: string[] = []) => {
    m.sets.push(key);
    if (m.dropSets?.some((prefix) => key.startsWith(prefix))) return;
    if (m.hangPrefixes?.some((prefix) => key.startsWith(prefix))) return new Promise<never>(() => undefined);
    switch (m.mode) {
      case "json": m.store.set(key, { exp: Date.now() + ttlMs, json: JSON.stringify(value), tags }); return;
      case "throws": throw new Error("cache unavailable");
      case "hang": return new Promise<never>(() => undefined);
      default: return;
    }
  };
  return {
    ...actual,
    sharedGet: get as typeof SharedCache.sharedGet,
    sharedSet: set as typeof SharedCache.sharedSet,
    // a writer expires every entry stored with one of these tags, for every simulated instance
    expireSharedTags: ((tags: string[]) => { m.expired = [...(m.expired ?? []), ...tags]; if (m.mode === "json") for (const [k, v] of m.store) if (v.tags?.some((t) => tags.includes(t))) m.store.delete(k); }) as typeof SharedCache.expireSharedTags,
    expireSharedTagsNow: (async (tags: string[]) => { m.expired = [...(m.expired ?? []), ...tags]; if (m.mode === "json") for (const [k, v] of m.store) if (v.tags?.some((t) => tags.includes(t))) m.store.delete(k); }) as typeof SharedCache.expireSharedTagsNow,
    sharedCached: (async (key: string, ttlMs: number, load: () => Promise<unknown>, tags?: string[], opts?: { localMs?: number }) => {
      m.keys.push(key); m.tags.push(tags ?? []);
      switch (m.mode) {
        case "json": {
          const hit = await get(key);
          if (hit !== null) return hit;
          const value = await load();
          await set(key, value, ttlMs, tags);
          return JSON.parse(JSON.stringify(value));
        }
        case "fail": case "hang": return load();
        case "garbage": return { v: 0, junk: true };
        case "throws": throw new Error("cache unavailable");
        // the per-instance copy belongs to one simulated server instance
        default: return actual.sharedCached(`${m.generation}|${key}`, ttlMs, load, tags, opts);
      }
    }) as typeof SharedCache.sharedCached,
  };
}

/**
 * A stand-in for `after` from "next/server": registering is synchronous and records the task in `m.background` (nothing runs yet -
 * the platform runs it after the response, see settleBackground); with `m.afterUnavailable` it throws like the real one does when
 * there is no request scope or no waitUntil. Use as: vi.mock("next/server", async (orig) => nextServerModule(await orig(), cacheMode)).
 */
export function nextServerModule<T extends object>(actual: T, m: CacheMode): T {
  return {
    ...actual,
    after: (task: unknown) => {
      if (m.afterUnavailable) throw new Error("`after` was called outside a request scope.");
      (m.background ??= []).push(task);
    },
  };
}

/** Puts the simulated request in scope (after() works); returns a function that takes it away (after() then throws). */
export function startRequestScope(m: CacheMode): () => void {
  m.afterUnavailable = false;
  return () => { m.afterUnavailable = true; };
}

/** What the platform does after the response: runs the tasks given to after() and waits (briefly - a hung cache never settles) for them. */
export async function settleBackground(m: CacheMode, capMs = 300): Promise<void> {
  const pending = m.background ?? [];
  m.background = [];
  if (pending.length === 0) return;
  const runs = pending.map((t) => Promise.resolve().then(() => (typeof t === "function" ? (t as () => unknown)() : t)));
  await Promise.race([Promise.allSettled(runs), new Promise((resolve) => setTimeout(resolve, capMs))]);
}
