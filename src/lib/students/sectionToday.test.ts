import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";
import { WEDNESDAY } from "@/test-support/studentSectionWorld";
import type { Section } from "@/types";

// lib/students/sectionToday.ts (the entry student/me/today writes) and lib/students/sectionSources.ts (which cached copy it can use).

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });
const sectionA = { id: "secA", courseId: "cCSE", year: 2 } as unknown as Section & { id: string };
const sectionB = { id: "secB", courseId: "cCSE", year: 2 } as unknown as Section & { id: string };

async function modules() {
  vi.resetModules();
  cacheMode.generation++;
  const today = await import("@/lib/students/sectionToday");
  const core = await import("@/lib/students/sectionCore");
  const sources = await import("@/lib/students/sectionSources");
  const peek = await import("@/lib/cache/sharedPeek");
  return { ...today, ...core, ...sources, ...peek };
}
const timing = () => ({
  numberOfPeriods: 7, collegeStartTime: "09:00", periodDurationMinutes: 50, lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [],
  periods: [{ period: 1, startTime: "09:00", endTime: "09:50" }],
  semesters: [{ semester: 3, startDate: Timestamp.fromDate(new Date("2026-07-01T00:00:00Z")), endDate: Timestamp.fromDate(new Date("2027-05-31T00:00:00Z")) }],
}) as never;
const slot = (id: string, over: Record<string, unknown> = {}) => ({ id, day: "WED", periodNumber: 1, sectionId: "secA", subjectId: "m1", subjectName: "M", facultyId: "f", facultyName: "F", classroom: "R1", semester: 3, ...over });
const input = (over: Record<string, unknown> = {}) => ({
  collegeId: "c1", section: sectionA, day: "WED", course: { id: "cCSE", name: "B.Tech", code: "BTECH" }, timing: timing(), academicYear: "2026-27",
  slots: [slot("s1"), slot("s2", { periodNumber: 2 })],
  labModes: new Map([["secA_l1", { batchWise: true, batchByFaculty: { f: "Batch 1" } }]]), labChecked: ["l1", "l1", "m1"], shortCodes: new Map([["m1", "M1"]]),
  ...over,
}) as never;

beforeEach(() => { vi.setSystemTime(WEDNESDAY); cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.dropSets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; });

describe("sectionToday", () => {
  it("uses the documented key, tag and 60-second TTL", async () => {
    const m = await modules();
    expect(m.sectionTodayKey("c1", "secA", "WED")).toBe("sectionToday|c1|secA|WED");
    expect(m.sectionTodayTag("c1")).toBe("sectionToday:c1");
    expect(m.SECTION_TODAY_TTL_MS).toBe(60_000);
  });

  it("stores in the background (registered with after() before the call returns), and a peek returns it with revived Timestamps and its own copy", async () => {
    const m = await modules();
    expect(m.storeSectionToday(input())).toBe("stored");
    expect(cacheMode.background).toHaveLength(1);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual(["sectionToday|c1|secA|WED"]);
    const a = (await m.peekSectionToday("c1", sectionA, "WED"))!;
    expect(a.labChecked).toEqual(["l1", "m1"]); // de-duplicated
    expect(a.labModes).toEqual([["secA_l1", { batchWise: true, batchByFaculty: { f: "Batch 1" } }]]);
    expect(a.shortCodes).toEqual({ m1: "M1" });
    expect(a.timing!.semesters![0].startDate).toBeInstanceOf(Timestamp);
    a.shortCodes.m1 = "scribble"; a.labChecked.length = 0; a.slots.length = 0;
    const b = (await m.peekSectionToday("c1", sectionA, "WED"))!;
    expect(b.shortCodes.m1).toBe("M1");
    expect(b.labChecked.length).toBe(2);
    expect(b.slots.length).toBe(2);
  });

  it("storing is skipped, and nothing is started, where after() is unavailable; and above 1.5 MB", async () => {
    const m = await modules();
    removeContext();
    expect(m.storeSectionToday(input())).toBe("skipped-no-background");
    removeContext = startRequestScope(cacheMode);
    expect(m.storeSectionToday(input({ slots: [slot("big", { classroom: "x".repeat(1_600_000) })] }))).toBe("skipped-oversize");
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([]);
  });

  it("a peek is a look only: it stores nothing and a miss is null", async () => {
    const m = await modules();
    expect(await m.peekSectionToday("c1", sectionA, "WED")).toBeNull();
    expect(cacheMode.sets).toEqual([]);
  });

  it("validates version, college, section, weekday, course and year", async () => {
    const m = await modules();
    m.storeSectionToday(input()); await settleBackground(cacheMode);
    const good = JSON.parse(cacheMode.store.get("sectionToday|c1|secA|WED")!.json);
    expect(m.usableToday(good, "c1", sectionA, "WED")).toBe(true);
    for (const [bad, section, college, day] of [
      [{ ...good, v: 2 }, sectionA, "c1", "WED"], [{ ...good, collegeId: "c2" }, sectionA, "c1", "WED"], [{ ...good, sectionId: "x" }, sectionA, "c1", "WED"],
      [{ ...good, day: "THU" }, sectionA, "c1", "WED"], [good, { ...sectionA, courseId: "y" }, "c1", "WED"], [good, { ...sectionA, year: 4 }, "c1", "WED"],
      [good, sectionA, "c2", "WED"], [good, sectionA, "c1", "THU"], [null, sectionA, "c1", "WED"], [{ ...good, academicYear: 3 }, sectionA, "c1", "WED"],
    ] as const) expect(m.usableToday(bad, college, section as never, day)).toBe(false);
  });

  it("every element is checked: a corrupted slot, lab mode, subject id, short code, course or timing makes the entry unusable", async () => {
    const m = await modules();
    m.storeSectionToday(input()); await settleBackground(cacheMode);
    const good = JSON.parse(cacheMode.store.get("sectionToday|c1|secA|WED")!.json);
    const t = good.timing;
    const corrupt: Record<string, unknown>[] = [
      { slots: [null] }, { slots: [5] }, { slots: ["s1"] }, { slots: [{ id: "x" }] }, { slots: [{ ...good.slots[0], id: 7 }] },
      { slots: [{ ...good.slots[0], periodNumber: "1" }] }, { slots: [{ ...good.slots[0], day: 3 }] }, { slots: [{ ...good.slots[0], semester: "3" }] },
      { slots: [{ ...good.slots[0], subjectId: 9 }] }, { slots: [{ ...good.slots[0], labBatch: 1 }] }, { slots: [{ ...good.slots[0], midScope: "1" }] },
      { slots: [good.slots[0], undefined] }, { slots: {} },
      { labModes: [1] }, { labModes: [["k"]] }, { labModes: [[1, {}]] }, { labModes: [["k", null]] }, { labModes: [["k", {}]] },
      { labModes: [["k", { batchWise: "yes", batchByFaculty: {} }]] }, { labModes: [["k", { batchWise: true, batchByFaculty: { a: 1 } }]] },
      { labModes: [["k", { batchWise: true, batchByFaculty: {}, batchByPeriod: { WED_1: 2 } }]] }, { labModes: [["k", { batchWise: true, batchByFaculty: {}, batchByPeriodFaculty: { WED_1: { a: 1 } } }]] },
      { labChecked: [1] }, { labChecked: "l1" }, { shortCodes: { m1: 5 } }, { shortCodes: [] }, { shortCodes: null },
      { course: {} }, { course: { id: 1 } }, { course: "x" },
      { timing: { ...t, numberOfPeriods: "7" } }, { timing: { ...t, numberOfPeriods: null } }, { timing: "x" },
      { timing: { ...t, semesters: [{}] } }, { timing: { ...t, semesters: [{ semester: "3" }] } }, { timing: { ...t, semesters: [{ semester: 3, startDate: "2026-07-01" }] } },
      { timing: { ...t, periods: [{ period: 1 }] } }, { timing: { ...t, periods: [null] } }, { timing: { ...t, shortBreaks: [3] } }, { timing: { ...t, lunchBreak: "x" } },
    ];
    for (const patch of corrupt) {
      const bad = { ...good, ...patch };
      expect(m.usableToday(bad, "c1", sectionA, "WED"), JSON.stringify(patch)).toBe(false);
      cacheMode.store.set("sectionToday|c1|secA|WED", { exp: Date.now() + 60_000, json: JSON.stringify(bad) });
      const fresh = await modules(); // a new instance: nothing remembered
      expect(await fresh.peekSectionToday("c1", sectionA, "WED"), JSON.stringify(patch)).toBeNull();
    }
    // the untouched entry is still good, and a slot with only the optional fields missing is fine
    expect(m.usableToday({ ...good, slots: [{ id: "a", day: "WED", periodNumber: 1 }] }, "c1", sectionA, "WED")).toBe(true);
    expect(m.usableToday({ ...good, course: null, timing: null }, "c1", sectionA, "WED")).toBe(true);
  });

  it("an entry stored for another college, section or weekday is never returned for this one, even under a forged key", async () => {
    const m = await modules();
    m.storeSectionToday(input()); await settleBackground(cacheMode);
    const raw = cacheMode.store.get("sectionToday|c1|secA|WED")!;
    cacheMode.store.set("sectionToday|c1|secB|WED", raw);
    cacheMode.store.set("sectionToday|c2|secA|WED", raw);
    cacheMode.store.set("sectionToday|c1|secA|THU", raw);
    expect(await m.peekSectionToday("c1", sectionB, "WED")).toBeNull();
    expect(await m.peekSectionToday("c2", sectionA, "WED")).toBeNull();
    expect(await m.peekSectionToday("c1", sectionA, "THU")).toBeNull();
  });

  it("is never cached for an id that contains the key separator", async () => {
    const m = await modules();
    expect(m.storeSectionToday(input({ section: { ...sectionA, id: "sec|A" } }))).toBe("skipped-uncacheable");
    expect(m.storeSectionToday(input({ collegeId: "c|1" }))).toBe("skipped-uncacheable");
    expect(cacheMode.background).toEqual([]);
    expect(await m.peekSectionToday("c|1", sectionA, "WED")).toBeNull();
    expect(cacheMode.gets).toEqual([]);
  });

  it("a failing, throwing, hanging or garbage cache is null on a peek and never throws on a store", async () => {
    for (const mode of ["fail", "garbage", "throws", "hang"] as const) {
      const m = await modules();
      cacheMode.mode = mode;
      expect(() => m.storeSectionToday(input())).not.toThrow();
      await settleBackground(cacheMode);
      expect(await m.peekSectionToday("c1", sectionA, "WED")).toBeNull();
    }
  });
});

describe("peekTodaySources: which cached copy today can use", () => {
  const fillBoth = async () => {
    const m = await modules();
    m.storeSectionToday(input());
    cacheMode.store.set("sectionCore|c1|secA", { exp: Date.now() + 60_000, json: JSON.stringify({
      v: 1, courseId: "cCSE", year: 2, course: null, timing: null, academicYear: "2026-27", slots: [slot("c1")], subjects: [], labSettings: [],
    }) });
    await settleBackground(cacheMode);
  };

  it("asks for both entries at the same time, and prefers sectionToday", async () => {
    await fillBoth();
    const m = await modules();
    cacheMode.gets = [];
    const got = await m.peekTodaySources("c1", sectionA, "WED");
    expect([...cacheMode.gets].sort()).toEqual(["sectionCore|c1|secA", "sectionToday|c1|secA|WED"]);
    expect(got.today?.sectionId).toBe("secA");
    expect(got.core).toBeNull();
  });

  it("uses sectionCore when there is no sectionToday, and nothing when neither is there", async () => {
    await fillBoth();
    cacheMode.store.delete("sectionToday|c1|secA|WED");
    const m = await modules();
    const got = await m.peekTodaySources("c1", sectionA, "WED");
    expect(got.today).toBeNull();
    expect(got.core?.slots[0].id).toBe("c1");
    cacheMode.store.clear();
    expect(await (await modules()).peekTodaySources("c1", sectionA, "WED")).toEqual({ today: null, core: null });
  });

  it("does no lookup at all when this instance already holds the sectionToday entry", async () => {
    await fillBoth();
    const m = await modules();
    await m.peekTodaySources("c1", sectionA, "WED");
    cacheMode.gets = [];
    const again = await m.peekTodaySources("c1", sectionA, "WED");
    expect(again.today?.sectionId).toBe("secA");
    expect(cacheMode.gets).toEqual([]);
  });

  it("on a Sunday (no weekday) only sectionCore is asked", async () => {
    await fillBoth();
    const m = await modules();
    cacheMode.gets = [];
    const got = await m.peekTodaySources("c1", sectionA, null);
    expect(cacheMode.gets).toEqual(["sectionCore|c1|secA"]);
    expect(got.core).not.toBeNull();
  });

  it("one hanging namespace costs one timeout, not two, and the other entry is still used", async () => {
    await fillBoth();
    const m = await modules();
    cacheMode.hangPrefixes = ["sectionToday|"];
    const started = performance.now();
    const got = await m.peekTodaySources("c1", sectionA, "WED");
    const elapsed = performance.now() - started;
    expect(got.today).toBeNull();
    expect(got.core?.slots[0].id).toBe("c1"); // sectionCore answered while sectionToday hung
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(450); // two timeouts in a row would be 500 ms or more
    expect(m.isPeekBreakerOpen("sectionToday")).toBe(true);
    expect(m.isPeekBreakerOpen("sectionCore")).toBe(false);
  });
});
