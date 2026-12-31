import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { settleBackground, startRequestScope } from "@/test-support/fleetCacheMock";

// The college's substitutions in force as ONE pool shared by every server instance (lib/leave/substitutionPool.ts), used by
// getActiveSubstitutionsForDates (lib/leave/periodCoverage.ts). A new instance finds the pool another one built instead of reading
// every live leave of the college again; the answers must be the same, and no older than the 2 minutes the per-instance copy allowed.

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string; tags?: string[] }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

const T0 = new Date("2026-12-16T05:00:00Z"); // Wednesday
const DATE = "2026-12-16";
let fake: FakeFirestore;
let removeScope: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeScope = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeScope(); });

const ts = (iso: string) => Timestamp.fromDate(new Date(iso));
const sub = (sectionId: string, slotId: string, over: Record<string, unknown> = {}) => ({
  date: DATE, day: "WED", periodNumber: 1, sectionId, sectionName: sectionId, subjectId: "sub1", subjectName: "Maths",
  timetableSlotId: slotId, substituteFacultyId: "F9", substituteFacultyName: "Cover", ...over,
});
const leave = (status: string, uid: string, name: string, subs: unknown[], extra: Record<string, unknown> = {}) => ({
  uid, employeeName: name, status, fromDate: ts("2026-12-16T00:00:00Z"), toDate: ts("2026-12-17T00:00:00Z"), periodSubstitutions: subs, adjustmentRequests: [], reason: "private reason", ...extra,
});

function seed(college = "c1", label = "") {
  const C = `colleges/${college}`;
  fake.seed(`${C}/leaveRequests/l1`, leave("APPROVED", "u1", `${label}Away One`, [sub("secA", "slotA")]));
  // still being decided, but the substitute ACCEPTED that very period: it is already in force
  fake.seed(`${C}/leaveRequests/l2`, leave("PENDING_HOD", "u2", `${label}Away Two`, [sub("secB", "slotB")], {
    adjustmentRequests: [{ kind: "SUBSTITUTE", assigneeFacultyId: "F9", periods: [{ date: DATE, timetableSlotId: "slotB", status: "ACCEPTED" }] }],
  }));
  fake.seed(`${C}/leaveRequests/l3`, leave("PENDING_HOD", "u3", `${label}Away Three`, [sub("secC", "slotC")])); // nobody accepted: not in force
  fake.seed(`${C}/leaveRequests/l4`, leave("REJECTED", "u4", `${label}Away Four`, [sub("secD", "slotD")]));
  fake.seed(`${C}/leaveRequests/old`, leave("APPROVED", "u5", `${label}Long Ago`, [sub("secA", "slotA", { date: "2026-10-01" })], { toDate: ts("2026-10-02T00:00:00Z"), fromDate: ts("2026-10-01T00:00:00Z") }));
  fake.seed(`${C}/staffAdjustments/a1`, { status: "ACTIVE", subjectUid: "u9", subjectName: `${label}Adjusted`, periodSubstitutions: [sub("secE", "slotE", { periodNumber: 2 })] });
  fake.seed(`${C}/staffAdjustments/a2`, { status: "CANCELLED", subjectUid: "u8", subjectName: "Gone", periodSubstitutions: [sub("secF", "slotF")] });
  for (const [sec, slot, period] of [["secA", "slotA", 1], ["secB", "slotB", 1], ["secC", "slotC", 1], ["secD", "slotD", 1], ["secE", "slotE", 2], ["secF", "slotF", 1]] as const) {
    fake.seed(`${C}/timetableSlots/${slot}`, { sectionId: sec, day: "WED", periodNumber: period, subjectId: "sub1", courseId: "co1", year: 1 });
  }
  fake.seed(`${C}/courseYearTimings/co1_year1`, { courseId: "co1", year: 1, numberOfPeriods: 2 });
}
const IN_FORCE = ["slotA", "slotB", "slotE"];
// documents the pool reads from Firestore: the leaves passing the query (4: l1 l2 l3 l4 minus REJECTED = l1 l2 l3) and the active adjustments (a1)
const POOL_DOCS = 3 + 1;

async function instance() {
  vi.resetModules();
  cacheMode.generation++;
  const m = await import("@/lib/leave/periodCoverage");
  const p = await import("@/lib/leave/substitutionPool");
  const peek = await import("@/lib/cache/sharedPeek");
  return { ...m, ...p, ...peek, db: asFirestore(fake), get: async (opts: Parameters<typeof m.getActiveSubstitutionsForDates>[3] = {}, dates = [DATE], college = "c1") => {
    const before = fake.readCount;
    const out = await m.getActiveSubstitutionsForDates(asFirestore(fake), college, dates, opts);
    const reads = fake.readCount - before;
    await settleBackground(cacheMode);
    return { slots: out.map((s) => s.timetableSlotId).sort(), out, reads };
  } };
}

beforeEach(() => {
  vi.setSystemTime(T0); fake = new FakeFirestore({ latencyMs: 0 }); seed();
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = []; cacheMode.expired = []; cacheMode.afterUnavailable = false;
});

describe("the shared substitution pool", () => {
  it("gives the same substitutions with no shared cache, a cold shared cache and a warm one; only what is in force", async () => {
    cacheMode.mode = "fail";
    const none = await (await instance()).get();
    expect(none.slots).toEqual(IN_FORCE);
    cacheMode.mode = "json"; cacheMode.store.clear();
    const cold = await (await instance()).get();
    const warm = await (await instance()).get();
    expect(cold.slots).toEqual(IN_FORCE);
    expect(warm.slots).toEqual(IN_FORCE);
    expect(JSON.stringify(warm.out)).toBe(JSON.stringify(none.out));
    expect(JSON.stringify(cold.out)).toBe(JSON.stringify(none.out));
    // who is covered and for whom still comes through
    expect(warm.out.find((s) => s.timetableSlotId === "slotA")).toMatchObject({ requesterUid: "u1", requesterName: "Away One", substituteFacultyId: "F9" });
    expect(warm.out.find((s) => s.timetableSlotId === "slotE")).toMatchObject({ requesterUid: "u9", requesterName: "Adjusted" });
  });

  it("a new server instance finds the pool and does not read the college's leaves or adjustments again", async () => {
    const first = await (await instance()).get();
    const second = await (await instance()).get();
    expect(first.reads - second.reads).toBe(POOL_DOCS + 3); // the leave and adjustment documents, and the 3 periods the first one read to store each section's week
    expect(second.reads).toBeGreaterThan(0);
    // and a different date / section filter on a third instance uses the same pool too
    const third = await (await instance()).get({ sectionIds: ["secA"] });
    expect(third.slots).toEqual(["slotA"]);
  });

  it("stores only what the readers use, in the background, with the college's tag and a 2-minute life", async () => {
    const i = await instance();
    const before = fake.readCount;
    await i.getActiveSubstitutionsForDates(i.db, "c1", [DATE]);
    expect(cacheMode.background.length).toBe(1); // registered with after() while the request ran
    expect(cacheMode.store.has("substitutionPool|c1")).toBe(false); // the write has not run: nothing waited for it
    await settleBackground(cacheMode);
    expect(fake.readCount).toBeGreaterThan(before);
    const e = cacheMode.store.get("substitutionPool|c1")!;
    expect(e.tags).toEqual(["substitutionPool:c1"]);
    expect(e.exp - Date.now()).toBe(120_000);
    const pool = JSON.parse(e.json);
    expect(Object.keys(pool).sort()).toEqual(["at", "entries", "start", "v"]);
    expect(pool.entries).toHaveLength(3);
    expect(pool.entries.map((x: { req: object }) => Object.keys(x.req).sort())).toEqual(Array(3).fill(["employeeName", "uid"])); // no leave request fields
    expect(e.json).not.toContain("private reason");
    expect(e.json).not.toContain("PENDING_HOD");
    expect(e.json).not.toContain("_seconds"); // no Timestamp
  });

  it("never serves a pool older than 2 minutes, even when another instance picks it up late", async () => {
    // (Asked per section so that the instance's older per-request result copy - 2 minutes from when IT was computed, as before - is not what is tested.)
    await (await instance()).get(); // built at T0
    vi.setSystemTime(new Date(T0.getTime() + 100_000));
    const late = await instance();
    expect((await late.get({ sectionIds: ["secA"] })).slots).toEqual(["slotA"]); // 100 s old: used
    fake.seed("colleges/c1/staffAdjustments/a3", { status: "ACTIVE", subjectUid: "u7", subjectName: "New", periodSubstitutions: [sub("secG", "slotG")] });
    fake.seed("colleges/c1/timetableSlots/slotG", { sectionId: "secG", day: "WED", periodNumber: 3, subjectId: "sub1", courseId: "co1", year: 1 });
    vi.setSystemTime(new Date(T0.getTime() + 115_000));
    expect((await late.get({ sectionIds: ["secG"] })).slots).toEqual([]); // 15 s after it picked the pool up, but the pool is 115 s old: still the old pool
    vi.setSystemTime(new Date(T0.getTime() + 121_000));
    expect((await late.get({ sectionIds: ["secG", "secZ"] })).slots).toEqual(["slotG"]); // the pool's own 2 minutes are over: read again, not another 2 minutes (another section list = another result key)
    expect((await (await instance()).get({ sectionIds: ["secG"] })).slots).toEqual(["slotG"]); // an instance asking now finds the pool the late one just rebuilt, or builds it
  });

  it("a writer's invalidateSubstitutionCache expires the pool for every instance at once", async () => {
    const a = await instance();
    await a.get();
    const b = await instance();
    await b.get(); // b holds it
    fake.seed("colleges/c1/staffAdjustments/a3", { status: "ACTIVE", subjectUid: "u7", subjectName: "New", periodSubstitutions: [sub("secG", "slotG")] });
    fake.seed("colleges/c1/timetableSlots/slotG", { sectionId: "secG", day: "WED", periodNumber: 3, subjectId: "sub1", courseId: "co1", year: 1 });
    expect((await b.get()).slots).toEqual(IN_FORCE); // not yet: still its 2 minutes
    a.invalidateSubstitutionCache("c1"); // e.g. a substitute accepted a period (adjustment-response)
    expect(cacheMode.expired).toEqual(["substitutionPool:c1"]);
    expect(cacheMode.store.has("substitutionPool|c1")).toBe(false);
    expect((await a.get()).slots).toEqual([...IN_FORCE, "slotG"].sort()); // the writer sees it
    const c = await instance(); // and so does any other instance
    expect((await c.get()).slots).toEqual([...IN_FORCE, "slotG"].sort());
    // another college's pool is not touched
    expect(cacheMode.expired).not.toContain("substitutionPool:c2");
  });

  it("fresh (the attendance write gate) reads Firestore, ignores the pool and does not write one", async () => {
    const a = await instance();
    await a.get(); // a pool is stored
    cacheMode.sets = []; cacheMode.background = [];
    const gate = await (await instance()).get({ fresh: true });
    expect(gate.reads).toBeGreaterThanOrEqual(POOL_DOCS);
    expect(gate.slots).toEqual(IN_FORCE);
    expect(cacheMode.sets).toEqual([]);
    expect(cacheMode.background).toEqual([]);
  });

  it("colleges never share a pool", async () => {
    seed("c2", "Other ");
    fake.seed("colleges/c2/staffAdjustments/a1", { status: "ACTIVE", subjectUid: "x9", subjectName: "Other Adjusted", periodSubstitutions: [sub("secE", "slotE", { periodNumber: 2 })] });
    const i = await instance();
    const one = await i.get({}, [DATE], "c1");
    const two = await i.get({}, [DATE], "c2");
    expect(one.out.find((s) => s.timetableSlotId === "slotA")?.requesterName).toBe("Away One");
    expect(two.out.find((s) => s.timetableSlotId === "slotA")?.requesterName).toBe("Other Away One");
    expect([...cacheMode.store.keys()].sort()).toEqual(["substitutionPool|c1", "substitutionPool|c2"]);
    const fresh = await instance();
    expect((await fresh.get({}, [DATE], "c2")).out.find((s) => s.timetableSlotId === "slotA")?.requesterName).toBe("Other Away One");
  });

  it("a date earlier than the pool starts at reads Firestore and replaces the pool with an earlier-starting one", async () => {
    await (await instance()).get(); // start = 10 days before today
    const early = await instance();
    const out = await early.get({}, ["2026-11-20"]); // before the pool's start
    expect(out.reads).toBeGreaterThanOrEqual(POOL_DOCS);
    expect(JSON.parse(cacheMode.store.get("substitutionPool|c1")!.json).start).toBe("2026-11-20");
    const after = await (await instance()).get({}, ["2026-11-25"]); // covered by the new, earlier pool
    expect(after.reads).toBeLessThan(out.reads);
  });

  it("a cache that fails, throws, hangs or returns garbage changes nothing: the pool is read from Firestore", async () => {
    await (await instance()).get(); // stores each section's week, so every run below starts alike
    cacheMode.store.clear();
    const baseline = await (await instance()).get();
    for (const mode of ["fail", "garbage", "throws", "hang"] as const) {
      cacheMode.mode = mode; cacheMode.store.clear();
      const r = await (await instance()).get();
      expect(r.slots).toEqual(IN_FORCE);
      expect(JSON.stringify(r.out)).toBe(JSON.stringify(baseline.out));
      expect(r.reads).toBe(baseline.reads);
    }
  });

  it("a malformed or too-old entry is ignored, never an error: the pool is read again and replaces it", async () => {
    await (await instance()).get();
    const good = JSON.parse(cacheMode.store.get("substitutionPool|c1")!.json);
    const bad: Record<string, unknown>[] = [
      { ...good, v: 2 }, { ...good, entries: "x" }, { ...good, entries: [null] }, { ...good, entries: [{ req: { uid: "u" } }] },
      { ...good, entries: [{ req: { uid: 5 }, sub: good.entries[0].sub }] }, { ...good, entries: [{ req: good.entries[0].req, sub: { ...good.entries[0].sub, date: 20261216 } }] },
      { ...good, entries: [{ req: good.entries[0].req, sub: { ...good.entries[0].sub, periodNumber: "1" } }] },
      { ...good, entries: [{ req: good.entries[0].req, sub: { ...good.entries[0].sub, timetableSlotId: undefined } }] },
      { ...good, start: "2099-01-01" }, { ...good, at: Date.now() - 121_000 }, { ...good, at: "now" }, { ...good, at: Date.now() + 3_600_000 }, { v: 1 }, "junk", 7,
    ];
    for (const b of bad) {
      cacheMode.store.set("substitutionPool|c1", { exp: Date.now() + 120_000, json: JSON.stringify(b), tags: ["substitutionPool:c1"] });
      const r = await (await instance()).get();
      expect(r.slots, JSON.stringify(b).slice(0, 60)).toEqual(IN_FORCE);
      expect(r.reads).toBeGreaterThanOrEqual(POOL_DOCS);
      expect(JSON.parse(cacheMode.store.get("substitutionPool|c1")!.json).entries).toHaveLength(3); // replaced by a good one
    }
  });

  it("concurrent first callers of one instance share one read of the leaves", async () => {
    const i = await instance();
    const before = fake.readCount;
    const results = await Promise.all(Array.from({ length: 25 }, () => i.getActiveSubstitutionsForDates(i.db, "c1", [DATE])));
    expect(results.every((r) => r.length === 3)).toBe(true);
    const concurrent = fake.readCount - before;
    const solo = await (async () => { fake = new FakeFirestore({ latencyMs: 0 }); seed(); cacheMode.store.clear(); const j = await instance(); return (await j.get()).reads; })();
    expect(concurrent).toBe(solo);
  });

  it("where after() cannot register nothing is stored and the answer is the same", async () => {
    await (await instance()).get(); // stores each section's week, so both runs below start alike
    cacheMode.store.clear();
    const baseline = await (await instance()).get();
    cacheMode.store.clear(); cacheMode.sets = [];
    cacheMode.afterUnavailable = true;
    const r = await (await instance()).get();
    cacheMode.afterUnavailable = false;
    expect(r.slots).toEqual(IN_FORCE);
    expect(r.reads).toBe(baseline.reads);
    expect(cacheMode.store.has("substitutionPool|c1")).toBe(false);
  });

  it("a write that rejects inside the callback never affects the answer", async () => {
    cacheMode.mode = "throws";
    const r = await (await instance()).get();
    expect(r.slots).toEqual(IN_FORCE);
  });

  it("prewarmSubstitutions starts the pool lookup beside other cache lookups: a hung cache costs one wait, not two in a row", async () => {
    cacheMode.mode = "hang";
    const i = await instance();
    const started = performance.now();
    i.prewarmSubstitutions(i.db, "c1", [DATE]); // what the student routes do first
    await i.sharedPeek("sectionToday|c1|secA|WED"); // their section lookup, hanging for its 250 ms in parallel
    const out = await i.getActiveSubstitutionsForDates(i.db, "c1", [DATE]); // by now the pool lookup has had its 250 ms too
    const ms = performance.now() - started;
    expect(out).toHaveLength(3);
    expect(ms).toBeGreaterThanOrEqual(200);
    expect(ms).toBeLessThan(450); // asked one after the other it would be 500 ms or more
    expect(i.isPeekBreakerOpen("substitutionPool")).toBe(true);
  });

  it("prewarmSubstitutions never throws and leaves nothing unhandled when Firestore fails", async () => {
    const unhandled: unknown[] = [];
    const on = (r: unknown) => { unhandled.push(r); };
    process.on("unhandledRejection", on);
    try {
      const i = await instance();
      const broken = { collection: () => { throw new Error("firestore down"); } } as unknown as FirebaseFirestore.Firestore;
      expect(() => i.prewarmSubstitutions(broken, "c1", [DATE])).not.toThrow();
      await new Promise((r) => setTimeout(r, 10));
      // and a real request afterwards still works and is not left with the failed attempt
      expect((await i.get()).slots).toEqual(IN_FORCE);
    } finally {
      process.off("unhandledRejection", on);
    }
    expect(unhandled).toEqual([]);
  });
});
