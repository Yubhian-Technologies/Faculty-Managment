import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ map: new Map<string, { v: unknown; tags: string[]; ttl?: number }>(), fail: false }));
vi.mock("@vercel/functions", () => ({
  getCache: () => ({
    get: async (k: string) => { if (store.fail) throw new Error("down"); return store.map.get(k)?.v ?? null; },
    set: async (k: string, v: unknown, o?: { tags?: string[]; ttl?: number }) => { if (store.fail) throw new Error("down"); store.map.set(k, { v, tags: o?.tags ?? [], ttl: o?.ttl }); },
    expireTag: async (t: string | string[]) => { const tags = Array.isArray(t) ? t : [t]; for (const [k, e] of store.map) if (e.tags.some((x) => tags.includes(x))) store.map.delete(k); },
    delete: async (k: string) => { store.map.delete(k); },
  }),
}));

beforeEach(() => { store.map.clear(); store.fail = false; vi.resetModules(); });
afterEach(() => { vi.unstubAllEnvs(); });

async function load(onVercel: boolean) {
  vi.stubEnv("VERCEL", onVercel ? "1" : "");
  vi.stubEnv("VITEST", "");
  return import("./sharedCache");
}

describe("sharedCached", () => {
  it("with localMs 0 and no Runtime Cache it simply loads each time (the caller has its own cache)", async () => {
    const { sharedCached } = await load(false);
    const fn = vi.fn(async () => 1);
    await sharedCached("k0", 60_000, fn, [], { localMs: 0 });
    await sharedCached("k0", 60_000, fn, [], { localMs: 0 });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("off Vercel it is the plain per-instance cache: nothing is sent to the Runtime Cache", async () => {
    const { sharedCached } = await load(false);
    const fn = vi.fn(async () => 7);
    expect(await sharedCached("k1", 60_000, fn)).toBe(7);
    expect(await sharedCached("k1", 60_000, fn)).toBe(7);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(store.map.size).toBe(0);
  });

  it("on Vercel a second instance reads the stored value instead of loading again", async () => {
    let a = await load(true);
    const load1 = vi.fn(async () => ({ n: 5 }));
    expect(await a.sharedCached("roster", 60_000, load1, ["students:c1"])).toEqual({ n: 5 });
    await Promise.resolve();
    expect(store.map.get("roster")).toMatchObject({ v: { n: 5 }, tags: ["students:c1"], ttl: 60 });
    // a new instance: its own memory is empty
    vi.resetModules();
    a = await load(true);
    const load2 = vi.fn(async () => ({ n: 99 }));
    expect(await a.sharedCached("roster", 60_000, load2, ["students:c1"])).toEqual({ n: 5 });
    expect(load2).not.toHaveBeenCalled();
  });

  it("expiring a tag makes the next instance load again", async () => {
    const a = await load(true);
    await a.sharedCached("r2", 60_000, async () => 1, ["students:c1"]);
    await Promise.resolve();
    a.expireSharedTags(["students:c1"]);
    await new Promise((r) => setTimeout(r, 0));
    vi.resetModules();
    const b = await load(true);
    const fn = vi.fn(async () => 2);
    expect(await b.sharedCached("r2", 60_000, fn)).toBe(2);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("a Runtime Cache that fails is skipped; the data is still read", async () => {
    store.fail = true;
    const a = await load(true);
    expect(await a.sharedCached("r3", 60_000, async () => "ok")).toBe("ok");
  });
});
