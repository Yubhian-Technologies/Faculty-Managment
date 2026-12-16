import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// sharedSet's optional `name` argument: only the label Vercel's observability shows for an item. It never changes the key, and a caller
// that does not pass one (every existing consumer, `sharedCached` included) stores exactly what it always did.
// The Runtime Cache exists only on Vercel, so this test pretends to be there (VERCEL=1, no VITEST) with a fake `getCache`.

const store = vi.hoisted(() => ({ set: vi.fn(), get: vi.fn(), expireTag: vi.fn() }));
vi.mock("@vercel/functions", () => ({ getCache: () => store }));

const saved = { VERCEL: process.env.VERCEL, VITEST: process.env.VITEST };
beforeEach(() => { vi.resetModules(); store.set.mockReset().mockResolvedValue(undefined); store.get.mockReset().mockResolvedValue(null); process.env.VERCEL = "1"; delete process.env.VITEST; });
afterEach(() => { if (saved.VERCEL === undefined) delete process.env.VERCEL; else process.env.VERCEL = saved.VERCEL; if (saved.VITEST !== undefined) process.env.VITEST = saved.VITEST; });

describe("sharedSet name", () => {
  it("without a name the item is labelled as before: the key's first 80 characters", async () => {
    const { sharedSet } = await import("./sharedCache");
    const key = "legacyConsumer|" + "x".repeat(100);
    await sharedSet(key, { a: 1 }, 60_000, ["t"]);
    expect(store.set).toHaveBeenCalledWith(key, { a: 1 }, { ttl: 60, tags: ["t"], name: key.slice(0, 80) });
  });

  it("with a name only the label changes: the key, ttl and tags are exactly the same", async () => {
    const { sharedSet } = await import("./sharedCache");
    await sharedSet("sectionToday|c1|secA|WED", { a: 1 }, 60_000, ["sectionToday:c1"], "sectionToday#9a41c7d2");
    expect(store.set).toHaveBeenCalledTimes(1);
    const [key, value, options] = store.set.mock.calls[0];
    expect(key).toBe("sectionToday|c1|secA|WED"); // the real key, unhashed here (getCache hashes it as before) and unchanged
    expect(value).toEqual({ a: 1 });
    expect(options).toEqual({ ttl: 60, tags: ["sectionToday:c1"], name: "sectionToday#9a41c7d2" });
  });

  it("a failing store is still swallowed, named or not", async () => {
    store.set.mockRejectedValue(new Error("down"));
    const { sharedSet } = await import("./sharedCache");
    await expect(sharedSet("k", 1, 1000)).resolves.toBeUndefined();
    await expect(sharedSet("k", 1, 1000, [], "ns#abcd1234")).resolves.toBeUndefined();
  });

  it("sharedCached (an existing consumer) still stores with the key-derived label", async () => {
    const { sharedCached } = await import("./sharedCache");
    const key = "someCache|c1|thing";
    expect(await sharedCached(key, 30_000, async () => ({ v: 1 }), ["tag"], { localMs: 0 })).toEqual({ v: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(store.set).toHaveBeenCalledWith(key, { v: 1 }, { ttl: 30, tags: ["tag"], name: key.slice(0, 80) });
  });

  it("storeInBackground writes the real key with the hashed label through this very sharedSet", async () => {
    vi.doMock("next/server", () => ({ after: (task: () => Promise<void>) => { void task(); } }));
    const { storeInBackground, observabilityName } = await import("./sharedPeek");
    expect(storeInBackground("sectionCore|c1|secA", { a: 1 }, 60_000, ["sectionCore:c1"])).toBe("stored");
    await new Promise((r) => setTimeout(r, 0));
    const [key, , options] = store.set.mock.calls[0];
    expect(key).toBe("sectionCore|c1|secA");
    expect(options).toEqual({ ttl: 60, tags: ["sectionCore:c1"], name: observabilityName("sectionCore|c1|secA") });
    expect(options.name).toMatch(/^sectionCore#[0-9a-f]{8}$/);
    vi.doUnmock("next/server");
  });
});
