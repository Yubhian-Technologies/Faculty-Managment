import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { sectionTodayKey } from "@/lib/students/sectionToday";
import { sectionCoreKey } from "@/lib/students/sectionCore";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// GET student/me/today with the section's data coming from the fleet-wide cache when it is there:
//   1. `sectionToday` (written by this route from its own narrow reads), 2. `sectionCore` (written by the weekly timetable page),
//   3. otherwise the narrow reads the route has always made. Same answer from each; never more reads than the old route.

let fake: FakeFirestore;
let caller = { uid: "u1", role: "STUDENT", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

// This file is about the section caches. The substitution pool (lib/leave/substitutionPool.ts, its own tests) is left out of it: its
// lookups and writes would add keys, gets and background writes to the exact lists asserted here.
vi.mock("@/lib/leave/substitutionPool", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/leave/substitutionPool")>()),
  readSharedPool: async () => null,
  writeSharedPool: () => undefined,
}));

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

/** One server instance (its own module state: the per-instance memo of cache lookups, the substitution caches). */
async function instance() {
  vi.resetModules();
  cacheMode.generation++;
  const today = (await import("./route")).GET;
  const timetable = (await import("../timetable/route")).GET;
  const run = async (uid: string, collegeId = "c1", settle = true) => {
    caller = { uid, role: "STUDENT", collegeId };
    const before = fake.readCount;
    const res = await today();
    const body = (await res.json()) as Record<string, unknown>;
    const reads = fake.readCount - before;
    if (settle) await settleBackground(cacheMode);
    return { status: res.status, body, reads };
  };
  const tt = async (uid: string) => {
    caller = { uid, role: "STUDENT", collegeId: "c1" };
    const before = fake.readCount;
    const res = await timetable(new Request("http://x/api/college/student/me/timetable"));
    await res.json();
    const reads = fake.readCount - before;
    await settleBackground(cacheMode);
    return { status: res.status, reads };
  };
  return { today: run, timetable: tt };
}

const world = (opts: Parameters<typeof seedStudentWorld>[1] = {}) => {
  fake = new FakeFirestore({ latencyMs: 0 });
  seedStudentWorld(fake, { courseSubjects: 40, curriculumRows: 2, ...opts });
};
const entry = (day = "WED", section = "secA", college = "c1") => cacheMode.store.get(sectionTodayKey(college, section, day));

// What the route read before any cache: student 1 + section 1 + settings 1 + course 1 + timing 1 + 9 slots of the day
// (7 current ones and the older semester's and year's) + 6 lab-setting lookups + 6 subjects. (secB, with 7 slots + 6 + 6: 24.)
const OLD_NARROW = 26;
const OLD_NARROW_SECTION_B = 24;

describe("student/me/today: section data from the fleet-wide cache", () => {
  beforeEach(() => {
    vi.setSystemTime(WEDNESDAY);
    cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.dropSets = []; cacheMode.background = []; cacheMode.hangPrefixes = [];
    world({ labSettings: "none" });
  });

  it("the first request reads exactly what the old route read, and stores the entry from those reads", async () => {
    const i = await instance();
    const first = await i.today("u1");
    expect(first.status).toBe(200);
    expect(first.reads).toBe(OLD_NARROW);
    expect(cacheMode.sets).toEqual([sectionTodayKey("c1", "secA", "WED")]);
    expect(entry()).toBeDefined();
  });

  it("storing costs no Firestore read: the same request with the store switched off reads the same", async () => {
    cacheMode.dropSets = ["sectionToday|"];
    const withoutStore = (await (await instance()).today("u1")).reads;
    cacheMode.dropSets = [];
    cacheMode.store.clear();
    const withStore = (await (await instance()).today("u1")).reads;
    expect(withStore).toBe(withoutStore);
    expect(withStore).toBe(OLD_NARROW);
  });

  it("a classmate on the same instance, and a new instance while the shared entry is warm, read only the student and the section", async () => {
    const one = await instance();
    await one.today("u1");
    expect((await one.today("u2")).reads).toBe(2);
    const two = await instance();
    expect((await two.today("u1")).reads).toBe(2);
    expect((await two.today("u3")).reads).toBe(OLD_NARROW_SECTION_B); // another section: its own first request
  });

  it("another section, another college and another weekday never use the entry", async () => {
    seedStudentWorld(fake, { college: "c2", label: "Other ", courseSubjects: 40, curriculumRows: 2, labSettings: "none" });
    const i = await instance();
    await i.today("u1"); // c1 secA WED stored
    expect((await i.today("u3")).reads).toBe(OLD_NARROW_SECTION_B); // secB
    const other = await i.today("u1", "c2");
    expect(other.reads).toBe(OLD_NARROW); // college c2, same ids: its own first request
    expect(JSON.stringify(other.body)).toContain("Other Subject");
    expect(JSON.stringify((await i.today("u1")).body)).not.toContain("Other Subject");
    expect(cacheMode.sets.filter((k) => k.startsWith("sectionToday|"))).toEqual([
      "sectionToday|c1|secA|WED", "sectionToday|c1|secB|WED", "sectionToday|c2|secA|WED",
    ]);
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 24 * 3_600_000)); // Thursday: a different key
    const thursday = await (await instance()).today("u1");
    expect(thursday.reads).toBeGreaterThan(2);
    expect(thursday.body.day).toBe("THU");
    expect(cacheMode.sets).toContain("sectionToday|c1|secA|THU");
  });

  it("the cache is used only after 60 seconds have not passed: it expires, then the next request reads and stores again", async () => {
    const i = await instance();
    await i.today("u1");
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 59_000));
    expect((await (await instance()).today("u2")).reads).toBe(2);
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 61_000));
    const after = await (await instance()).today("u2");
    expect(after.reads).toBe(OLD_NARROW);
    expect(cacheMode.sets.filter((k) => k.startsWith("sectionToday|")).length).toBe(2);
  });

  it("a timetable or lab-batch change shows only after the entry expires (up to about 60-70 s) - the documented staleness", async () => {
    cacheMode.store.clear();
    world({ labSettings: "split" });
    const i = await instance();
    const first = await i.today("u1");
    const periods = (b: Record<string, unknown>) => (b.periods as { periodNumber: number; subjectName: string; labBatch: string }[]);
    expect(periods(first.body).find((p) => p.periodNumber === 1)?.subjectName).toBe("Subject m1");
    expect(periods(first.body).filter((p) => p.labBatch).map((p) => p.periodNumber)).toEqual([5]);
    const col = fake.doc("colleges/c1/timetableSlots/secA_WED_1");
    await col.update({ subjectName: "Changed Subject" });
    await fake.doc("colleges/c1/sectionLabBatchSettings/secA_l1").update({ batchWise: false });
    // inside the window: still the stored view
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 55_000));
    const stale = await (await instance()).today("u1");
    expect(periods(stale.body).find((p) => p.periodNumber === 1)?.subjectName).toBe("Subject m1");
    expect(periods(stale.body).filter((p) => p.labBatch).map((p) => p.periodNumber)).toEqual([5]);
    expect(periods(stale.body).map((p) => p.periodNumber)).not.toContain(6);
    // the same instance keeps its own copy of a lookup for 10 s more: still within the 70 s bound
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 61_000));
    const fresh = await (await instance()).today("u1");
    expect(periods(fresh.body).find((p) => p.periodNumber === 1)?.subjectName).toBe("Changed Subject");
    expect(periods(fresh.body).filter((p) => p.labBatch)).toEqual([]); // l1 is "no batch" now: whole section, no batch shown
    expect(periods(fresh.body).map((p) => p.periodNumber)).toContain(6); // its second period, hidden from Batch 1 before, shows
  });

  it("a student whose batch shows subjects the first one did not read only costs the extra subject lookups", async () => {
    cacheMode.store.clear();
    world({ labSettings: "split" });
    const i = await instance();
    await i.today("u1"); // Batch 1 sees lab l1 (P5) but not l2 (P7 is Batch 2 by period): its subjects are m1..m4 and l1
    expect(JSON.parse(entry()!.json).shortCodes.l2).toBeUndefined();
    const batch2 = await i.today("u2"); // sees l1 (P6) and l2 (P7)
    expect(batch2.reads).toBe(2 + 1); // l2's short code, nothing else
    const baseline = await (async () => { cacheMode.dropSets = ["sectionToday|"]; cacheMode.store.clear(); return (await instance()).today("u2"); })();
    expect(batch2.body).toEqual(baseline.body);
  });

  it("an entry that does not hold a lab setting a live period needs reads just that setting", async () => {
    const i = await instance();
    await i.today("u1");
    const stored = JSON.parse(entry()!.json);
    stored.labChecked = stored.labChecked.filter((id: string) => id !== "l1");
    cacheMode.store.set(sectionTodayKey("c1", "secA", "WED"), { exp: Date.now() + 60_000, json: JSON.stringify(stored) });
    const reads = (await (await instance()).today("u2")).reads;
    expect(reads).toBe(2 + 1); // the one setting document l1
  });

  it("a malformed or mismatching entry is ignored: the narrow reads are made and the answer is the same", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    const good = JSON.parse(entry()!.json);
    const bad: Record<string, unknown>[] = [
      { ...good, v: 2 }, { ...good, collegeId: "c9" }, { ...good, sectionId: "secB" }, { ...good, day: "THU" },
      { ...good, courseId: "other" }, { ...good, year: 3 }, { ...good, slots: "nope" }, { ...good, shortCodes: null }, { v: 1 }, "junk", 42,
    ];
    for (const b of bad) {
      cacheMode.store.set(sectionTodayKey("c1", "secA", "WED"), { exp: Date.now() + 60_000, json: JSON.stringify(b) });
      const r = await (await instance()).today("u2");
      expect(r.body).toEqual({ ...baseline, student: (r.body as { student: unknown }).student });
      expect(r.reads).toBe(OLD_NARROW);
    }
  });

  it("a cache that fails, throws, hangs or answers with garbage never changes the answer, and costs the old narrow reads", async () => {
    const baseline = (await (await instance()).today("u2")).body;
    for (const mode of ["fail", "garbage", "throws", "hang"] as const) {
      cacheMode.mode = mode; cacheMode.store.clear();
      const r = await (await instance()).today("u2");
      expect(r.status).toBe(200);
      expect(r.body).toEqual(baseline);
      expect(r.reads).toBe(OLD_NARROW);
    }
  });

  it("20 requests at once on a cold section never read more than 20 old requests would, and what is stored is one consistent entry", async () => {
    const i = await instance();
    const before = fake.readCount;
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => i.today(n % 2 ? "u1" : "u2")));
    const total = fake.readCount - before;
    expect(results.every((r) => r.status === 200)).toBe(true);
    // Requests that start before the first one has stored the entry make the narrow reads (no single-flight on purpose); later ones read 2.
    expect(total).toBeGreaterThanOrEqual(OLD_NARROW);
    expect(total).toBeLessThanOrEqual(20 * OLD_NARROW);
    const stored = JSON.parse(cacheMode.store.get(sectionTodayKey("c1", "secA", "WED"))!.json);
    expect(stored.sectionId).toBe("secA");
    expect(stored.slots.length).toBe(9);
    const bodies = results.map((r) => JSON.stringify((r.body as { periods: unknown }).periods));
    expect(new Set(bodies).size).toBe(1); // both students (same batch labels in a world with no lab settings) got the same periods
    expect((await i.today("u1")).reads).toBe(2);
    expect((await (await instance()).today("u2")).reads).toBe(2);
  });

  it("concurrent first requests that all miss store identical entries (the last write is as good as any)", async () => {
    cacheMode.dropSets = [];
    const i = await instance();
    const written: string[] = [];
    const realSet = cacheMode.store.set.bind(cacheMode.store);
    cacheMode.store.set = ((k: string, v: { exp: number; json: string }) => { written.push(v.json); return realSet(k, v); }) as typeof cacheMode.store.set;
    await Promise.all(Array.from({ length: 6 }, () => i.today("u1")));
    cacheMode.store.set = realSet;
    expect(written.length).toBeGreaterThan(0);
    expect(new Set(written).size).toBe(1);
  });
});

describe("the three sources give the same answer", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.dropSets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; });

  const worlds: Parameters<typeof seedStudentWorld>[1][] = [
    { labSettings: "split", extras: true, substitution: true },
    { labSettings: "none" },
    { labSettings: "split", substitution: true },
  ];
  const students = ["u1", "u2", "u3", "u4", "u5", "u6", "u99"];

  it("narrow reads, the sectionToday entry and the sectionCore entry", async () => {
    for (const w of worlds) {
      // 1. the narrow reads: nothing is ever stored
      world(w); cacheMode.dropSets = ["sectionToday|", "sectionCore|"]; cacheMode.store.clear();
      const narrow = await instance();
      const fromNarrow = [] as unknown[];
      for (const u of students) fromNarrow.push((await narrow.today(u)).body);

      // 2. the sectionToday entry: the first student of each section stores it, the others read it
      world(w); cacheMode.dropSets = []; cacheMode.store.clear();
      const first = await instance();
      for (const u of ["u1", "u3", "u4"]) await first.today(u); // fills secA, secB, secBS
      const warm = await instance();
      const fromToday = [] as unknown[];
      for (const u of students) fromToday.push((await warm.today(u)).body);
      expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(true);

      // 3. the sectionCore entry only (written by the weekly timetable page); sectionToday never stored
      world(w); cacheMode.dropSets = ["sectionToday|"]; cacheMode.store.clear();
      const seeder = await instance();
      for (const u of ["u1", "u3", "u4"]) await seeder.timetable(u);
      expect(cacheMode.store.has(sectionCoreKey("c1", "secA"))).toBe(true);
      const core = await instance();
      const fromCore = [] as unknown[];
      for (const u of students) fromCore.push((await core.today(u)).body);

      expect(fromToday).toEqual(fromNarrow);
      expect(fromCore).toEqual(fromNarrow);
    }
  });

  it("a sectionCore hit reads only the student and the section; the timetable page that stored it reads what it always did", async () => {
    world({ labSettings: "none" }); cacheMode.dropSets = ["sectionToday|"];
    const i = await instance();
    const tt = await i.timetable("u1");
    expect(tt.reads).toBe(187); // Stage 1's 185 plus the stored week's version + copy, read before the section's first view builds it
    expect(cacheMode.sets).toEqual([sectionCoreKey("c1", "secA")]);
    const sets = cacheMode.sets.length;
    expect((await (await instance()).today("u2")).reads).toBe(2);
    expect(cacheMode.sets.length).toBe(sets); // today stored nothing: sectionToday is dropped and sectionCore is never written by it
  });

  it("when both entries exist, both are looked up together and sectionToday is the one used; a repeat on that instance looks up nothing", async () => {
    world({ labSettings: "none" });
    const i = await instance();
    await i.today("u1"); // stores sectionToday from its narrow reads
    await i.timetable("u1"); // stores sectionCore
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED")) && cacheMode.store.has(sectionCoreKey("c1", "secA"))).toBe(true);
    cacheMode.gets = [];
    const j = await instance();
    const first = await j.today("u2");
    expect(first.reads).toBe(2);
    expect([...cacheMode.gets].sort()).toEqual([sectionCoreKey("c1", "secA"), sectionTodayKey("c1", "secA", "WED")].sort());
    cacheMode.gets = [];
    await j.today("u1");
    expect(cacheMode.gets).toEqual([]); // this instance remembers the entry: no lookup at all
  });
});

describe("timeouts, breakers, corrupted entries, background writes", () => {
  beforeEach(() => {
    vi.setSystemTime(WEDNESDAY);
    cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.dropSets = []; cacheMode.background = []; cacheMode.hangPrefixes = [];
    world({ labSettings: "none" });
  });
  const timed = async <T,>(f: () => Promise<T>) => { const t = performance.now(); const out = await f(); return { out, ms: performance.now() - t }; };

  it("a cache that never answers costs one timeout (the two lookups run together), then nothing for 5 seconds, then it is tried again", async () => {
    const baseline = (await (await instance()).today("u2")).body;
    cacheMode.store.clear(); cacheMode.sets = [];
    cacheMode.mode = "hang";
    const i = await instance();
    const first = await timed(() => i.today("u2"));
    expect(first.out.status).toBe(200);
    expect(first.out.body).toEqual(baseline);
    expect(first.out.reads).toBe(OLD_NARROW);
    expect(first.ms).toBeGreaterThanOrEqual(200);
    expect(first.ms).toBeLessThan(450); // two sequential timeouts, or an awaited store, would be 500 ms or more
    cacheMode.gets = [];
    const second = await timed(() => i.today("u1"));
    expect(second.out.reads).toBe(OLD_NARROW);
    expect(second.ms).toBeLessThan(150); // the breaker is open: no lookup, no waiting
    expect(cacheMode.gets).toEqual([]);
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 5_001)); // cooldown over
    cacheMode.mode = "json"; cacheMode.store.clear();
    const third = await timed(() => i.today("u1"));
    expect(third.out.reads).toBe(OLD_NARROW);
    expect(cacheMode.gets.length).toBe(2); // asked again (both entries)
    expect(await i.today("u2")).toMatchObject({ reads: 2 }); // and the entry the narrow reads stored is used: recovered
  });

  it("breakers are per cache namespace: with sectionToday hanging, sectionCore is still asked and used", async () => {
    const i0 = await instance();
    await i0.timetable("u1"); // stores sectionCore
    cacheMode.hangPrefixes = ["sectionToday|"];
    const i = await instance();
    cacheMode.gets = [];
    const first = await timed(() => i.today("u2"));
    expect(first.out.reads).toBe(2); // sectionCore answered
    expect(first.ms).toBeLessThan(450);
    cacheMode.gets = [];
    await i.today("u3"); // another section: nothing remembered for it, so it must look - but only where the breaker is closed
    expect(cacheMode.gets).toEqual([sectionCoreKey("c1", "secB")]); // sectionToday is skipped (breaker open), sectionCore is still asked
  });

  it("an entry with a corrupted element never gives a student an error: the narrow reads answer and replace it", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    const key = sectionTodayKey("c1", "secA", "WED");
    const good = JSON.parse(entry()!.json);
    const corrupt: Record<string, unknown>[] = [
      { slots: [null] }, { slots: [{ id: "x" }] }, { slots: [{ ...good.slots[0], periodNumber: "1" }] }, { labModes: [1] }, { labModes: [["k", {}]] },
      { labChecked: [1] }, { shortCodes: { m1: 1 } }, { course: {} }, { timing: { numberOfPeriods: "7" } }, { timing: { ...good.timing, semesters: [{}] } },
    ];
    for (const patch of corrupt) {
      cacheMode.store.set(key, { exp: Date.now() + 60_000, json: JSON.stringify({ ...good, ...patch }) });
      const r = await (await instance()).today("u1");
      expect(r.status, JSON.stringify(patch)).toBe(200);
      expect(r.body).toEqual(baseline);
      expect(r.reads).toBe(OLD_NARROW);
      expect(JSON.parse(entry()!.json).slots.every((s: { id?: string }) => typeof s?.id === "string")).toBe(true); // replaced by a good one
    }
  });

  it("the same for sectionCore entries (written by the weekly page): corrupted slot, subject or lab setting", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    cacheMode.store.clear(); cacheMode.dropSets = ["sectionToday|"];
    await (await instance()).timetable("u1");
    const key = sectionCoreKey("c1", "secA");
    const good = JSON.parse(cacheMode.store.get(key)!.json);
    for (const patch of [{ slots: [null] }, { subjects: [{}] }, { labSettings: [{ id: "x", batchWise: "yes" }] }, { timing: { numberOfPeriods: "7" } }] as Record<string, unknown>[]) {
      cacheMode.store.set(key, { exp: Date.now() + 60_000, json: JSON.stringify({ ...good, ...patch }) });
      const r = await (await instance()).today("u1");
      expect(r.status, JSON.stringify(patch)).toBe(200);
      expect(r.body).toEqual(baseline);
      expect(r.reads).toBe(OLD_NARROW);
    }
  });

  it("the store is registered with after() inside the request, runs only after the response, and costs the response nothing", async () => {
    const i = await instance();
    const r = await i.today("u1", "c1", false); // not settled: the response is complete, the write is registered
    expect(r.status).toBe(200);
    expect(cacheMode.background).toHaveLength(1); // registered with after() while the request ran: the platform keeps the function alive for it
    expect(typeof cacheMode.background[0]).toBe("function"); // a callback: nothing was started, the response did not wait
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(false); // the write has not run yet
    await settleBackground(cacheMode);
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(true);
  });

  it("where after() is unavailable (no request scope / no waitUntil) nothing is written and the answer is the same", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    cacheMode.store.clear();
    removeContext();
    const r = await (await instance()).today("u1");
    removeContext = startRequestScope(cacheMode);
    expect(r.body).toEqual(baseline);
    expect(r.reads).toBe(OLD_NARROW);
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(false);
  });

  it("a write that fails, throws or rejects inside the after() callback never changes the response and leaves nothing unhandled", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    try {
      for (const mode of ["throws", "fail"] as const) {
        cacheMode.mode = mode; cacheMode.store.clear();
        const r = await (await instance()).today("u1"); // the callback runs (and fails) in settleBackground, after the response
        expect(r.status).toBe(200);
        expect(r.body).toEqual(baseline);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it("when after() cannot register (no request scope), both routes still answer, with the reads they always made, and write nothing", async () => {
    const baseline = (await (await instance()).today("u1")).body;
    cacheMode.store.clear(); cacheMode.sets = []; cacheMode.background = [];
    removeContext();
    try {
      const i = await instance();
      const t = await i.today("u1");
      const tt = await i.timetable("u1");
      expect(t.status).toBe(200);
      expect(t.body).toEqual(baseline);
      expect(t.reads).toBe(OLD_NARROW);
      expect(tt.status).toBe(200);
      expect(tt.reads).toBe(187); // the weekly page: 185 plus the stored week's version + copy
      expect(cacheMode.background).toEqual([]);
      expect(cacheMode.sets).toEqual([]);
    } finally {
      removeContext = startRequestScope(cacheMode);
    }
  });

  it("an entry above 1.5 MB is not stored and not retried; just under it is stored", async () => {
    const baseline = async (kb: number) => {
      fake = new FakeFirestore({ latencyMs: 0 });
      seedStudentWorld(fake, { courseSubjects: 40, curriculumRows: 2, labSettings: "none" });
      for (const id of ["secA_WED_1", "secA_WED_2", "secA_WED_3", "secA_WED_4"]) await fake.doc(`colleges/c1/timetableSlots/${id}`).update({ classroom: "x".repeat(kb * 1000) });
    };
    await baseline(450); // 4 x 450 kB = 1.8 MB
    cacheMode.store.clear(); cacheMode.sets = [];
    const i = await instance();
    const big = await i.today("u1");
    expect(big.status).toBe(200);
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(false);
    expect(cacheMode.background).toEqual([]);
    const again = await i.today("u2");
    expect(again.reads).toBe(OLD_NARROW); // still live reads - a normal fallback - and no write attempted
    expect(cacheMode.sets).toEqual([]);
    await baseline(300); // 4 x 300 kB = 1.2 MB
    cacheMode.store.clear();
    await (await instance()).today("u1");
    expect(cacheMode.store.has(sectionTodayKey("c1", "secA", "WED"))).toBe(true);
  });

  it("legacy lab settings (no sectionId) give the same periods from the narrow reads, sectionToday and sectionCore", async () => {
    world({ labSettings: "split" });
    for (const id of ["secA_l1", "secA_l2", "secB_l1"]) {
      const ref = fake.doc(`colleges/c1/sectionLabBatchSettings/${id}`);
      const data = { ...(fake.read(`colleges/c1/sectionLabBatchSettings/${id}`) as Record<string, unknown>) };
      delete data.sectionId; delete data.subjectId; delete data.collegeId;
      await ref.set(data);
    }
    cacheMode.dropSets = ["sectionToday|", "sectionCore|"];
    const narrow = [] as unknown[];
    const n = await instance();
    for (const u of ["u1", "u2", "u3"]) narrow.push((await n.today(u)).body);
    cacheMode.dropSets = ["sectionToday|"]; cacheMode.store.clear();
    const seeder = await instance();
    for (const u of ["u1", "u3"]) await seeder.timetable(u);
    const viaCore = [] as unknown[];
    const c = await instance();
    for (const u of ["u1", "u2", "u3"]) viaCore.push((await c.today(u)).body);
    cacheMode.dropSets = []; cacheMode.store.clear();
    const w = await instance();
    for (const u of ["u1", "u3"]) await w.today(u);
    const viaToday = [] as unknown[];
    const t = await instance();
    for (const u of ["u1", "u2", "u3"]) viaToday.push((await t.today(u)).body);
    expect(viaCore).toEqual(narrow);
    expect(viaToday).toEqual(narrow);
    // and the lab split is really in force (Batch 1 sees one lab period, Batch 2 two)
    const labPeriods = (b: unknown) => ((b as { periods: { labBatch: string; periodNumber: number }[] }).periods).filter((p) => p.labBatch).map((p) => p.periodNumber);
    expect(labPeriods(narrow[0])).toEqual([5]);
    expect(labPeriods(narrow[1])).toEqual([6, 7]);
  });
});
