import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";
import type { DashWeekSub } from "./studentDashWeekSubs";

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

const T0 = new Date("2026-12-16T05:00:00Z").getTime();
const MIN = 60_000;
const subs = (name = "Sub Teacher"): DashWeekSub[] => [{ date: "2026-12-16", timetableSlotId: "secA_WED_2", substituteFacultyName: name }];

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });
beforeEach(() => { vi.setSystemTime(T0); cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; });

async function instance() { vi.resetModules(); return import("./studentDashWeekSubs"); }

describe("student dashboard week substitutes, shared by every instance", () => {
  it("a second instance gets them without reading Firestore, unchanged", async () => {
    const one = await instance();
    const a = await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs());
    await settleBackground(cacheMode);
    const two = await instance();
    const read = vi.fn(async () => subs("Other"));
    expect(await two.loadDashWeekSubs("c1", "secA", "2026-12-14", read)).toEqual(a);
    expect(read).not.toHaveBeenCalled();
  });

  it("never older than 3 minutes from its Firestore read", async () => {
    const one = await instance();
    await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs());
    await settleBackground(cacheMode);
    vi.setSystemTime(T0 + 2 * MIN);
    const two = await instance();
    const read = vi.fn(async () => subs("New"));
    await two.loadDashWeekSubs("c1", "secA", "2026-12-14", read);
    expect(read).not.toHaveBeenCalled();
    vi.setSystemTime(T0 + 3 * MIN);
    expect((await two.loadDashWeekSubs("c1", "secA", "2026-12-14", read))[0].substituteFacultyName).toBe("New");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("an entry the cache still hands out after 3 minutes is refused", async () => {
    const one = await instance();
    await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs());
    await settleBackground(cacheMode);
    for (const e of cacheMode.store.values()) e.exp = Number.MAX_SAFE_INTEGER;
    vi.setSystemTime(T0 + 4 * MIN);
    const two = await instance();
    const read = vi.fn(async () => subs("New"));
    expect((await two.loadDashWeekSubs("c1", "secA", "2026-12-14", read))[0].substituteFacultyName).toBe("New");
  });

  it("each college, section and week is its own entry", async () => {
    const one = await instance();
    await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs());
    await settleBackground(cacheMode);
    const two = await instance();
    for (const [c, s, w] of [["c2", "secA", "2026-12-14"], ["c1", "secB", "2026-12-14"], ["c1", "secA", "2026-12-21"]] as const) {
      const read = vi.fn(async () => [] as DashWeekSub[]);
      await two.loadDashWeekSubs(c, s, w, read);
      expect(read, `${c} ${s} ${w}`).toHaveBeenCalledTimes(1);
    }
  });

  it.each(["fail", "garbage", "throws", "hang"] as const)("cache mode %s: reads Firestore as before and answers", async (mode) => {
    cacheMode.mode = mode;
    const one = await instance();
    const read = vi.fn(async () => subs());
    expect(await one.loadDashWeekSubs("c1", "secA", "2026-12-14", read)).toEqual(subs());
    expect(read).toHaveBeenCalledTimes(1);
  }, 10_000);

  it("a malformed or older-shape entry is not used", async () => {
    const one = await instance();
    const good = { v: 1, at: T0, subs: subs() };
    expect(one.usableWeekSubs(good, T0)).toBe(true);
    for (const b of [{ ...good, v: 0 }, { ...good, at: "x" }, { ...good, subs: "x" }, { ...good, subs: [{ date: "2026-12-16", timetableSlotId: 5, substituteFacultyName: "A" }] }, { ...good, subs: [null] }, null, []]) {
      expect(one.usableWeekSubs(b, T0), JSON.stringify(b)).toBe(false);
    }
    cacheMode.store.set(one.dashWeekSubsKey("c1", "secA", "2026-12-14"), { exp: Number.MAX_SAFE_INTEGER, json: JSON.stringify({ ...good, subs: [{ date: 1 }] }) });
    const read = vi.fn(async () => subs("Live"));
    expect((await one.loadDashWeekSubs("c1", "secA", "2026-12-14", read))[0].substituteFacultyName).toBe("Live");
  });

  it("keeps only what the dashboard shows - never who is on leave", async () => {
    const one = await instance();
    const full = [{ date: "2026-12-16", timetableSlotId: "secA_WED_2", day: "WED", periodNumber: 2, subjectName: "M", substituteFacultyId: "f9", substituteFacultyName: "Sub Teacher", requesterUid: "lu9", requesterName: "Leaver A" }];
    await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => one.slimSubs(full));
    await settleBackground(cacheMode);
    const stored = [...cacheMode.store.values()].map((e) => e.json).join(" ");
    expect(stored).toContain("Sub Teacher");
    expect(stored).not.toContain("Leaver A");
    expect(stored).not.toContain("lu9");
  });

  it("an id containing | is never shared; a caller changing its copy changes nothing", async () => {
    const one = await instance();
    await one.loadDashWeekSubs("c|1", "secA", "2026-12-14", async () => subs());
    await settleBackground(cacheMode);
    expect([...cacheMode.store.keys()].filter((k) => k.includes("c|1"))).toEqual([]);
    const a = await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs());
    a[0].substituteFacultyName = "CHANGED";
    expect(await one.loadDashWeekSubs("c1", "secA", "2026-12-14", async () => subs("X"))).toEqual(subs());
  });
});
