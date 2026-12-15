import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// lib/cache/sharedPeek.ts: a look at the fleet-wide cache that never loads, shares in-flight lookups, trips a per-namespace breaker on
// a timeout, and a size-guarded background write that is registered with Next's after().

const cache = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/cache/sharedCache", () => ({ sharedGet: cache.get, sharedSet: cache.set }));

// Next's after(): registering is synchronous and starts nothing; the platform runs the callback after the response. It throws where
// there is no request scope or no waitUntil (next dev / next start, a unit test) - `afterState.unavailable` simulates that.
const afterState = vi.hoisted(() => ({ unavailable: false, tasks: [] as (() => unknown)[] }));
vi.mock("next/server", () => ({
  after: (task: () => unknown) => {
    if (afterState.unavailable) throw new Error("`after` was called outside a request scope.");
    afterState.tasks.push(task);
  },
}));
const runAfter = async () => { const t = afterState.tasks.splice(0); await Promise.all(t.map((f) => f())); };

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); process.on("unhandledRejection", onUnhandled); });
afterAll(() => { vi.useRealTimers(); process.off("unhandledRejection", onUnhandled); });

const T0 = new Date("2026-12-16T05:00:00Z");
async function load() { vi.resetModules(); return import("./sharedPeek"); }
const tick = () => new Promise((r) => setTimeout(r, 0));
const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

beforeEach(() => { vi.setSystemTime(T0); cache.get.mockReset(); cache.set.mockReset(); afterState.tasks.length = 0; afterState.unavailable = false; unhandled.length = 0; });
afterEach(async () => { await tick(); expect(unhandled).toEqual([]); });

describe("sharedPeek: a look that never loads", () => {
  it("returns what the cache holds and stores nothing", async () => {
    cache.get.mockResolvedValue({ a: 1 });
    const { sharedPeek } = await load();
    expect(await sharedPeek("ns|k")).toEqual({ a: 1 });
    expect(cache.set).not.toHaveBeenCalled();
  });

  it("is null for a miss, an error and a rejected entry; none of them is remembered", async () => {
    const { sharedPeek } = await load();
    cache.get.mockResolvedValue(null);
    expect(await sharedPeek("ns|miss")).toBeNull();
    cache.get.mockRejectedValue(new Error("down"));
    expect(await sharedPeek("ns|err")).toBeNull();
    cache.get.mockImplementation(() => { throw new Error("sync throw"); });
    expect(await sharedPeek("ns|sync")).toBeNull();
    cache.get.mockResolvedValue({ bad: true });
    expect(await sharedPeek("ns|rej", { accept: () => false })).toBeNull();
    expect(await sharedPeek("ns|rej", { accept: () => { throw new Error("validator bug"); } })).toBeNull();
    cache.get.mockResolvedValue(null);
    expect(await sharedPeek("ns|miss")).toBeNull(); // asked again: the first miss was not kept
    expect(cache.get).toHaveBeenCalledTimes(6); // every call went to the cache: nothing was kept
  });

  it("keeps a valid value for 10 seconds in this instance, then asks again", async () => {
    cache.get.mockResolvedValue({ n: 1 });
    const { sharedPeek, peekMemo } = await load();
    await sharedPeek("ns|k"); await sharedPeek("ns|k"); await sharedPeek("ns|k");
    expect(cache.get).toHaveBeenCalledTimes(1);
    expect(peekMemo("ns|k")).toEqual({ n: 1 });
    vi.setSystemTime(new Date(T0.getTime() + 10_001));
    expect(peekMemo("ns|k")).toBeNull();
    cache.get.mockResolvedValue({ n: 2 });
    expect(await sharedPeek("ns|k")).toEqual({ n: 2 });
    expect(cache.get).toHaveBeenCalledTimes(2);
  });
});

describe("sharedPeek: lookups run in parallel and are shared", () => {
  it("lookups of different keys start together, without waiting for each other", async () => {
    const a = deferred<unknown>(); const b = deferred<unknown>();
    cache.get.mockImplementation((key: string) => (key === "x|a" ? a.promise : b.promise));
    const { sharedPeek } = await load();
    const pa = sharedPeek("x|a"); const pb = sharedPeek("y|b");
    await tick();
    expect(cache.get.mock.calls.map((c) => c[0]).sort()).toEqual(["x|a", "y|b"]); // both asked before either answered
    b.resolve({ b: 1 }); a.resolve({ a: 1 });
    expect(await Promise.all([pa, pb])).toEqual([{ a: 1 }, { b: 1 }]);
  });

  it("any number of concurrent callers of one key cost one lookup", async () => {
    const d = deferred<unknown>();
    cache.get.mockReturnValue(d.promise);
    const { sharedPeek } = await load();
    const calls = Array.from({ length: 25 }, () => sharedPeek("sectionToday|c1|secA|WED"));
    await tick();
    expect(cache.get).toHaveBeenCalledTimes(1);
    d.resolve({ ok: 1 });
    expect((await Promise.all(calls)).every((v) => (v as { ok: number }).ok === 1)).toBe(true);
    expect(cache.get).toHaveBeenCalledTimes(1);
  });

  it("different sections, colleges and weekdays are different lookups and never share an answer", async () => {
    cache.get.mockImplementation(async (key: string) => ({ key }));
    const { sharedPeek } = await load();
    const keys = ["sectionToday|c1|secA|WED", "sectionToday|c1|secB|WED", "sectionToday|c2|secA|WED", "sectionToday|c1|secA|THU"];
    const out = await Promise.all(keys.map((k) => sharedPeek<{ key: string }>(k)));
    expect(out.map((o) => o!.key)).toEqual(keys);
    expect(cache.get).toHaveBeenCalledTimes(4);
  });

  it("a settled lookup leaves the in-flight map: a null answer is not kept, a rejected one neither", async () => {
    const { sharedPeek } = await load();
    cache.get.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ v: 1 });
    expect(await sharedPeek("ns|k")).toBeNull();
    expect(await sharedPeek("ns|k")).toBeNull();
    expect(await sharedPeek("ns|k")).toEqual({ v: 1 });
    expect(cache.get).toHaveBeenCalledTimes(3);
  });

  it("rejected callers of a shared lookup all get null, and nothing is left unhandled", async () => {
    const d = deferred<unknown>();
    cache.get.mockReturnValue(d.promise);
    const { sharedPeek } = await load();
    const calls = Array.from({ length: 5 }, () => sharedPeek("ns|k"));
    d.reject(new Error("boom"));
    expect(await Promise.all(calls)).toEqual([null, null, null, null, null]);
  });
});

describe("sharedPeek: timeout and the circuit breaker", () => {
  it("a lookup that never answers is null after the timeout, then the in-flight entry is gone", async () => {
    cache.get.mockReturnValue(new Promise(() => undefined));
    const { sharedPeek, isPeekBreakerOpen } = await load();
    const started = performance.now();
    expect(await sharedPeek("ns|hang", { timeoutMs: 20 })).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
    expect(isPeekBreakerOpen("ns")).toBe(true);
    vi.setSystemTime(new Date(T0.getTime() + 5_001));
    cache.get.mockResolvedValue({ back: true });
    expect(await sharedPeek("ns|hang", { timeoutMs: 20 })).toEqual({ back: true }); // not stuck behind the abandoned lookup
  });

  it("a late rejection after the timeout is not an unhandled rejection", async () => {
    const d = deferred<unknown>();
    cache.get.mockReturnValue(d.promise);
    const { sharedPeek } = await load();
    expect(await sharedPeek("ns|late", { timeoutMs: 10 })).toBeNull();
    d.reject(new Error("too late"));
    await tick();
  });

  it("while open, lookups of that namespace are skipped; a remembered value is still served; other namespaces are not affected", async () => {
    const { sharedPeek, rememberPeek, isPeekBreakerOpen } = await load();
    rememberPeek("sectionToday|c1|secA|WED", { remembered: 1 });
    cache.get.mockImplementation((key: string) => (key.startsWith("sectionToday|") ? new Promise(() => undefined) : Promise.resolve({ key })));
    expect(await sharedPeek("sectionToday|c1|secB|WED", { timeoutMs: 20 })).toBeNull();
    expect(isPeekBreakerOpen("sectionToday")).toBe(true);
    expect(isPeekBreakerOpen("sectionCore")).toBe(false);
    cache.get.mockClear();
    expect(await sharedPeek("sectionToday|c1|secC|WED")).toBeNull(); // skipped: no lookup
    expect(cache.get).not.toHaveBeenCalled();
    expect(await sharedPeek("sectionToday|c1|secA|WED")).toEqual({ remembered: 1 }); // memory still answers
    expect(await sharedPeek("sectionCore|c1|secA")).toEqual({ key: "sectionCore|c1|secA" }); // independent breaker
    expect(cache.get).toHaveBeenCalledTimes(1);
  });

  it("closes by itself after 5 seconds; a trial that times out opens it again for another 5", async () => {
    cache.get.mockReturnValue(new Promise(() => undefined));
    const { sharedPeek, isPeekBreakerOpen } = await load();
    await sharedPeek("ns|a", { timeoutMs: 10 });
    expect(isPeekBreakerOpen("ns")).toBe(true);
    vi.setSystemTime(new Date(T0.getTime() + 4_999));
    expect(isPeekBreakerOpen("ns")).toBe(true);
    vi.setSystemTime(new Date(T0.getTime() + 5_001));
    expect(isPeekBreakerOpen("ns")).toBe(false);
    cache.get.mockClear();
    await sharedPeek("ns|b", { timeoutMs: 10 }); // the trial: asks, times out, reopens
    expect(cache.get).toHaveBeenCalledTimes(1);
    expect(isPeekBreakerOpen("ns")).toBe(true);
    vi.setSystemTime(new Date(T0.getTime() + 9_000));
    cache.get.mockClear();
    expect(await sharedPeek("ns|c")).toBeNull();
    expect(cache.get).not.toHaveBeenCalled();
    vi.setSystemTime(new Date(T0.getTime() + 10_100));
    cache.get.mockResolvedValue({ ok: 1 });
    expect(await sharedPeek("ns|d")).toEqual({ ok: 1 }); // recovered
  });

  it("a slow-but-answering cache, an error or a miss never opens the breaker", async () => {
    const { sharedPeek, isPeekBreakerOpen } = await load();
    cache.get.mockRejectedValue(new Error("x"));
    await sharedPeek("ns|a");
    cache.get.mockResolvedValue(null);
    await sharedPeek("ns|b");
    expect(isPeekBreakerOpen("ns")).toBe(false);
  });
});

describe("storeInBackground", () => {
  it("registers the write with after() inside the request, starts nothing until the platform runs it, and the write carries ttl, tags and a hashed item name", async () => {
    cache.set.mockResolvedValue(undefined);
    const { storeInBackground, observabilityName } = await load();
    expect(storeInBackground("sectionToday|c1|secA|WED", { a: 1 }, 60_000, ["t"])).toBe("stored");
    expect(afterState.tasks).toHaveLength(1); // registered synchronously, while the request is running
    expect(cache.set).not.toHaveBeenCalled(); // nothing started yet: the response is not waiting for it
    await runAfter();
    expect(cache.set).toHaveBeenCalledTimes(1);
    const [key, value, ttl, tags, name] = cache.set.mock.calls[0];
    expect([key, value, ttl, tags]).toEqual(["sectionToday|c1|secA|WED", { a: 1 }, 60_000, ["t"]]); // the key is exactly the key
    expect(name).toBe(observabilityName("sectionToday|c1|secA|WED"));
    expect(name).toMatch(/^sectionToday#[0-9a-f]{8}$/);
    expect(name).not.toContain("secA");
    expect(name).not.toContain("c1");
  });

  it("skips the write, and starts none, when registration fails (no request scope or no waitUntil)", async () => {
    afterState.unavailable = true;
    const { storeInBackground } = await load();
    expect(storeInBackground("ns|k", { a: 1 }, 1000)).toBe("skipped-no-background");
    await tick();
    expect(afterState.tasks).toEqual([]);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it("a write that rejects, throws or never answers never fails the callback, and nothing is left unhandled", async () => {
    const { storeInBackground } = await load();
    cache.set.mockRejectedValue(new Error("down"));
    expect(storeInBackground("ns|a", { a: 1 }, 1000)).toBe("stored");
    cache.set.mockImplementation(() => { throw new Error("sync"); });
    expect(storeInBackground("ns|b", { a: 1 }, 1000)).toBe("stored");
    await expect(runAfter()).resolves.toBeUndefined(); // both callbacks resolve normally
    cache.set.mockReturnValue(new Promise(() => undefined));
    expect(storeInBackground("ns|c", { a: 1 }, 1000)).toBe("stored"); // returns at once whatever the cache will do
    expect(storeInBackground("ns|d", undefined, 1000)).toBeDefined();
  });

  it("stores up to exactly 1.5 MB and skips above it, measured before anything is registered", async () => {
    cache.set.mockResolvedValue(undefined);
    const { storeInBackground, MAX_STORE_BYTES } = await load();
    const ofBytes = (n: number) => "a".repeat(n - 2); // JSON adds the two quotes
    expect(storeInBackground("ns|ok", ofBytes(MAX_STORE_BYTES), 1000)).toBe("stored");
    expect(storeInBackground("ns|big", ofBytes(MAX_STORE_BYTES + 1), 1000)).toBe("skipped-oversize");
    expect(afterState.tasks).toHaveLength(1); // nothing registered for the big one
    await runAfter();
    expect(cache.set.mock.calls.map((c) => c[0])).toEqual(["ns|ok"]);
  });

  it("does not measure or attempt an oversized key again for a minute", async () => {
    const { storeInBackground, MAX_STORE_BYTES } = await load();
    const big = "a".repeat(MAX_STORE_BYTES + 10);
    expect(storeInBackground("ns|big", big, 1000)).toBe("skipped-oversize");
    const spy = vi.spyOn(JSON, "stringify");
    expect(storeInBackground("ns|big", big, 1000)).toBe("skipped-oversize");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    vi.setSystemTime(new Date(T0.getTime() + 61_000));
    expect(storeInBackground("ns|big", big, 1000)).toBe("skipped-oversize"); // measured again, still too big
    expect(afterState.tasks).toEqual([]);
  });

  it("is skipped while the namespace's breaker is open, and registers nothing", async () => {
    cache.get.mockReturnValue(new Promise(() => undefined));
    const { sharedPeek, storeInBackground } = await load();
    await sharedPeek("ns|a", { timeoutMs: 10 });
    expect(storeInBackground("ns|b", { a: 1 }, 1000)).toBe("skipped-breaker");
    expect(afterState.tasks).toEqual([]);
    expect(storeInBackground("other|b", { a: 1 }, 1000)).toBe("stored");
  });

  it("namespaceOf is the key up to its first separator; observabilityName is that plus 8 hex of the SHA-1", async () => {
    const { namespaceOf, observabilityName } = await load();
    expect(namespaceOf("sectionToday|c1|secA|WED")).toBe("sectionToday");
    expect(namespaceOf("plain")).toBe("plain");
    const { createHash } = await import("node:crypto");
    expect(observabilityName("sectionCore|c1|secA")).toBe(`sectionCore#${createHash("sha1").update("sectionCore|c1|secA").digest("hex").slice(0, 8)}`);
    expect(observabilityName("sectionCore|c1|secA")).toBe(observabilityName("sectionCore|c1|secA")); // one item, one label
    expect(observabilityName("sectionCore|c1|secB")).not.toBe(observabilityName("sectionCore|c1|secA"));
  });
});
