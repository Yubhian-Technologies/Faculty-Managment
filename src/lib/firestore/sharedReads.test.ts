import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { cachedCollectionDocs, cachedValue, mapLimit } from "./sharedReads";

describe("mapLimit", () => {
  it("keeps input order and never exceeds the limit", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 6 - n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });
});

describe("cachedCollectionDocs", () => {
  it("reads a collection once within the TTL and serves id + data()", async () => {
    let reads = 0;
    const db = {
      collection: () => ({ doc: () => ({ collection: () => ({ get: async () => { reads++; return { docs: [{ id: "d1", data: () => ({ name: "CSE" }) }] }; } }) }) }),
    } as unknown as Firestore;
    const a = await cachedCollectionDocs(db, "college-x", "departments");
    const b = await cachedCollectionDocs(db, "college-x", "departments");
    expect(reads).toBe(1);
    expect(a[0].id).toBe("d1");
    expect(b[0].data()).toEqual({ name: "CSE" });
  });
});

describe("cachedValue", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-19T05:00:00Z")); });
  afterEach(() => vi.useRealTimers());
  const unique = () => `t${Math.random().toString(36).slice(2)}`;

  it("serves a value inside its lifetime and reloads it after", async () => {
    const key = unique(); let loads = 0;
    const load = async () => ++loads;
    expect(await cachedValue(key, 1000, load)).toBe(1);
    expect(await cachedValue(key, 1000, load)).toBe(1);
    vi.advanceTimersByTime(1001);
    expect(await cachedValue(key, 1000, load)).toBe(2);
  });

  it("does not keep a failed load", async () => {
    const key = unique(); let n = 0;
    await expect(cachedValue(key, 1000, async () => { n++; throw new Error("x"); })).rejects.toThrow();
    await Promise.resolve();
    expect(await cachedValue(key, 1000, async () => { n++; return "ok"; })).toBe("ok");
    expect(n).toBe(2);
  });

  it("a flood of one-off keys does not push out a busy shared entry that is still fresh", async () => {
    const hot = unique(); let hotLoads = 0;
    const loadHot = async () => ++hotLoads;
    await cachedValue(hot, 15 * 60_000, loadHot);
    // Several hundred students each leave a few entries of their own (more than the old 200-entry limit).
    for (let i = 0; i < 600; i++) {
      await cachedValue(`student-${i}`, 3 * 60_000, async () => i);
      if (i % 50 === 0) await cachedValue(hot, 15 * 60_000, loadHot); // the shared entry keeps being used
    }
    expect(hotLoads).toBe(1);
  });

  it("drops expired entries before fresh ones when it is full", async () => {
    const fresh = unique(); let freshLoads = 0;
    await cachedValue(fresh, 60 * 60_000, async () => ++freshLoads);
    for (let i = 0; i < 400; i++) await cachedValue(`old-${i}`, 1000, async () => i);
    vi.advanceTimersByTime(5000); // every "old" entry has expired
    for (let i = 0; i < 400; i++) await cachedValue(`new-${i}`, 60_000, async () => i);
    await cachedValue(fresh, 60 * 60_000, async () => ++freshLoads);
    expect(freshLoads).toBe(1);
  });

  it("stays bounded in memory", async () => {
    for (let i = 0; i < 5000; i++) await cachedValue(`flood-${i}`, 60 * 60_000, async () => i);
    // Not observable directly: the oldest flood entries must have been dropped, the newest kept.
    let reloaded = 0;
    await cachedValue("flood-0", 60 * 60_000, async () => { reloaded++; return 0; });
    let kept = 0;
    await cachedValue("flood-4999", 60 * 60_000, async () => { kept++; return 4999; });
    expect(reloaded).toBe(1);
    expect(kept).toBe(0);
  });
});
