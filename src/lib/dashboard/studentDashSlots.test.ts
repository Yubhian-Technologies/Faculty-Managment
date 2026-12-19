import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";
import type { DashSlotData } from "./studentDashSlots";

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

const T0 = new Date("2026-12-16T03:00:00Z").getTime();
const MIN = 60_000;

function sample(tag = "A"): DashSlotData {
  return {
    periods: [1, 2, 3],
    slots: [
      { id: `s1${tag}`, day: "WED", periodNumber: 1, startTime: "09:00", endTime: "09:50", code: "MATH", subjectId: "sub1", subjectName: "Maths", facultyId: "f1", facultyName: "Dr A", room: "101", labBatch: "", midScope: null, semester: 1 },
      { id: `s2${tag}`, day: "WED", periodNumber: 2, startTime: "09:50", endTime: "10:40", code: "LAB", subjectId: "sub2", subjectName: "Lab", facultyId: "f2", facultyName: "Dr B", room: "L1", labBatch: "Batch 1", midScope: 2, semester: 1 },
    ],
    midWindows: new Map([["c1|2|1", { 1: { from: null, to: "2026-10-01" }, 2: { from: "2026-10-10", to: "2026-12-20" } }]]),
    shortCodeMap: { sub1: "MATH", sub2: "LAB" },
  };
}

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });
beforeEach(() => { vi.setSystemTime(T0); cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; });

/** A new server instance: module memory starts empty, the fleet store (cacheMode.store) is kept. */
async function instance() {
  vi.resetModules();
  return import("./studentDashSlots");
}

describe("student dashboard section timetable, shared by every instance", () => {
  it("a second instance gets the first one's data without reading Firestore, unchanged", async () => {
    const one = await instance();
    const read1 = vi.fn(async () => sample());
    const a = await one.loadDashSlotData("c1", "secA", "2026-27", 1, read1);
    await settleBackground(cacheMode);
    expect(read1).toHaveBeenCalledTimes(1);

    const two = await instance();
    const read2 = vi.fn(async () => sample("OTHER"));
    const b = await two.loadDashSlotData("c1", "secA", "2026-27", 1, read2);
    expect(read2).not.toHaveBeenCalled();
    expect(b).toEqual(a);
    expect(b.midWindows.get("c1|2|1")?.[2]).toEqual({ from: "2026-10-10", to: "2026-12-20" });
  });

  it("never older than 15 minutes from its Firestore read: an instance that took it at minute 10 reads again at minute 15", async () => {
    const one = await instance();
    await one.loadDashSlotData("c1", "secA", "2026-27", 1, async () => sample());
    await settleBackground(cacheMode);

    vi.setSystemTime(T0 + 10 * MIN);
    const two = await instance();
    const read = vi.fn(async () => sample("NEW"));
    await two.loadDashSlotData("c1", "secA", "2026-27", 1, read);
    expect(read).not.toHaveBeenCalled();

    vi.setSystemTime(T0 + 15 * MIN);
    const c = await two.loadDashSlotData("c1", "secA", "2026-27", 1, read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(c.slots[0].id).toBe("s1NEW");
  });

  it("a fleet entry older than 15 minutes is refused even if the cache still hands it out", async () => {
    const one = await instance();
    await one.loadDashSlotData("c1", "secA", "2026-27", 1, async () => sample());
    await settleBackground(cacheMode);
    for (const e of cacheMode.store.values()) e.exp = Number.MAX_SAFE_INTEGER;
    vi.setSystemTime(T0 + 16 * MIN);
    const two = await instance();
    const read = vi.fn(async () => sample("NEW"));
    expect((await two.loadDashSlotData("c1", "secA", "2026-27", 1, read)).slots[0].id).toBe("s1NEW");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("each section, academic year and semester is its own entry; another college never sees it", async () => {
    const one = await instance();
    await one.loadDashSlotData("c1", "secA", "2026-27", 1, async () => sample());
    await settleBackground(cacheMode);
    const two = await instance();
    for (const [c, s, ay, sem] of [["c2", "secA", "2026-27", 1], ["c1", "secB", "2026-27", 1], ["c1", "secA", "2025-26", 1], ["c1", "secA", "2026-27", 2], ["c1", "secA", "2026-27", null]] as const) {
      const read = vi.fn(async () => sample("X"));
      await two.loadDashSlotData(c, s, ay, sem, read);
      expect(read, `${c} ${s} ${ay} ${sem}`).toHaveBeenCalledTimes(1);
    }
  });

  it.each(["fail", "garbage", "throws", "hang"] as const)("cache mode %s: reads Firestore as before and answers", async (mode) => {
    cacheMode.mode = mode;
    const one = await instance();
    const read = vi.fn(async () => sample());
    const out = await one.loadDashSlotData("c1", "secA", "2026-27", 1, read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(out.slots).toHaveLength(2);
  }, 10_000);

  it("a malformed or older-shape entry is not used", async () => {
    const one = await instance();
    const { dashSlotsKey, toStored, usableStored } = one;
    const good = toStored(sample(), T0);
    expect(usableStored(good, T0)).toBe(true);
    const broken = [
      { ...good, v: 0 },
      { ...good, at: "x" },
      { ...good, periods: ["1"] },
      { ...good, slots: [{ ...good.slots[0], periodNumber: "1" }] },
      { ...good, slots: [{ ...good.slots[0], labBatch: undefined }] },
      { ...good, midWindows: [["k", { 1: { from: 5, to: "2026-10-01" } }]] },
      { ...good, shortCodeMap: { sub1: 3 } },
      null, "junk",
    ];
    for (const b of broken) expect(usableStored(b, T0), JSON.stringify(b)).toBe(false);

    cacheMode.store.set(dashSlotsKey("c1", "secA", "2026-27", 1), { exp: Number.MAX_SAFE_INTEGER, json: JSON.stringify(broken[3]) });
    const read = vi.fn(async () => sample("LIVE"));
    expect((await one.loadDashSlotData("c1", "secA", "2026-27", 1, read)).slots[0].id).toBe("s1LIVE");
  });

  it("an id containing | is never shared", async () => {
    const one = await instance();
    await one.loadDashSlotData("c|1", "secA", "2026-27", 1, async () => sample());
    await settleBackground(cacheMode);
    expect([...cacheMode.store.keys()].filter((k) => k.includes("c|1"))).toEqual([]);
  });

  it("a caller changing its copy does not change what the next caller gets", async () => {
    const one = await instance();
    const a = await one.loadDashSlotData("c1", "secA", "2026-27", 1, async () => sample());
    a.slots[0].labBatch = "CHANGED"; a.periods.push(9); a.shortCodeMap.sub1 = "X"; a.midWindows.clear();
    const b = await one.loadDashSlotData("c1", "secA", "2026-27", 1, async () => sample("NEW"));
    expect(b).toEqual(sample());
  });
});
