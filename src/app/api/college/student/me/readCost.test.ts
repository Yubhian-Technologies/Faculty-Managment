import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { Timestamp } from "firebase-admin/firestore";
import { seedStudentWorld, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// Documents read per request by the two student timetable routes, counted by FakeFirestore (one per document, a missing
// document included; an empty query is not counted here although Firestore bills it one read).
// The world: section A has 42 week slots, 7 on the measured day with 6 distinct subjects, a course of 40 subjects with
// 2 curriculum rows each, 12 departments / courses. See studentSectionWorld.ts.

let fake: FakeFirestore;
let caller = { uid: "u1", role: "STUDENT", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
// The fleet-wide cache as Vercel's Runtime Cache behaves: JSON, shared by every server instance (every fresh() below).
const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(WEDNESDAY); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

async function fresh() {
  vi.resetModules();
  const today = (await import("./today/route")).GET;
  const timetable = (await import("./timetable/route")).GET;
  const reads = async (run: () => Promise<Response>) => { const before = fake.readCount; const res = await run(); expect(res.status).toBe(200); await res.json(); const n = fake.readCount - before; await settleBackground(cacheMode); return n; };
  return {
    today: (uid: string) => { caller = { ...caller, uid }; return reads(() => today()); },
    timetable: (uid: string) => { caller = { ...caller, uid }; return reads(() => timetable(new Request("http://x/api/college/student/me/timetable"))); },
  };
}

const world = (extra: Parameters<typeof seedStudentWorld>[1] = {}) => {
  cacheMode.store.clear(); cacheMode.sets = []; cacheMode.gets = [];
  fake = new FakeFirestore({ latencyMs: 0 });
  seedStudentWorld(fake, { courseSubjects: 40, curriculumRows: 2, labSettings: "none", ...extra });
};

// FOUR IMPLEMENTATIONS, same world (44 section slots, 9 on the measured day, a course of 40 subjects with 2 curriculum rows,
// 6 distinct subjects on the day). Columns: the first request of the fleet (a miss), a classmate on the same instance, a student of
// another section (its own miss), and a NEW server instance while the shared copy is warm.
//
//   1. ORIGINAL (before any of this):              today 26 / 26 / 24 / 26     timetable 185 / 83 / 175 / 185 (repeat 83)
//   2. STAGE 1 (sectionCore only, measured):       today 89 /  2 / 87 /  2     timetable 185 / 82 / 175 /  98 (repeat 82)
//   3. HYBRID without sectionToday (measured below): today 26 / 26 / 24 / 26 until the weekly timetable page stored sectionCore (then 2)
//   4. HYBRID with sectionToday (measured below):    today 26 /  2 / 24 /  2     timetable as Stage 1
// A miss never costs more than the original; a hit costs the student and the section lookup.
describe("read cost of the student timetable routes", () => {
  const ORIGINAL = { today: { cold: 26, sameSection: 26, otherSection: 24, newInstance: 26 }, todaySubstitution: { cold: 73, sameSection: 26, otherSection: 24, newInstance: 73 } };

  async function today(opts: { substitution?: boolean; dropToday?: boolean; timetableFirst?: boolean }) {
    world({ substitution: opts.substitution });
    cacheMode.dropSets = opts.dropToday ? ["sectionToday|"] : [];
    const one = await fresh();
    let afterTimetable: number | undefined;
    if (opts.timetableFirst) await one.timetable("u1");
    const out = { cold: await one.today("u1"), sameSection: await one.today("u2"), otherSection: await one.today("u3") };
    const two = await fresh();
    const newInstance = await two.today("u1");
    void afterTimetable;
    return { ...out, newInstance };
  }

  it("today, hybrid WITHOUT sectionToday: the original narrow reads until the weekly page stored sectionCore", async () => {
    const noTimetable = await today({ dropToday: true });
    console.log("READCOST hybrid-without-sectionToday today " + JSON.stringify(noTimetable));
    expect(noTimetable).toEqual({ cold: 26, sameSection: 26, otherSection: 24, newInstance: 26 });
    const afterTimetable = await today({ dropToday: true, timetableFirst: true });
    console.log("READCOST hybrid-without-sectionToday today after the weekly page " + JSON.stringify(afterTimetable));
    expect(afterTimetable).toEqual({ cold: 2, sameSection: 2, otherSection: 24, newInstance: 2 }); // section A stored, B did not
  });

  it("today, hybrid WITH sectionToday", async () => {
    const out = await today({});
    console.log("READCOST hybrid-with-sectionToday today " + JSON.stringify(out));
    expect(out).toEqual({ cold: 26, sameSection: 2, otherSection: 24, newInstance: 2 });
    for (const k of Object.keys(out) as (keyof typeof out)[]) expect(out[k]).toBeLessThanOrEqual(ORIGINAL.today[k]); // never more than the original
  });

  it("today with a leave substitute in the section (its timetable comes from the stored section week)", async () => {
    const out = await today({ substitution: true });
    console.log("READCOST hybrid-with-sectionToday today+substitution " + JSON.stringify(out));
    expect(out).toEqual({ cold: 75, sameSection: 2, otherSection: 24, newInstance: 6 }); // cold: +2 for the stored week; a new instance no longer reads every period of the section
    // A cold request may read the stored week's version + copy on top of the original (lib/students/sectionWeekStore.ts).
    for (const k of Object.keys(out) as (keyof typeof out)[]) expect(out[k]).toBeLessThanOrEqual(ORIGINAL.todaySubstitution[k] + (k === "cold" ? 2 : 0));
  });

  it("timetable: unchanged by the hybrid (it populates sectionCore from the reads it already makes)", async () => {
    world();
    const one = await fresh();
    const out = { cold: await one.timetable("u1"), repeat: await one.timetable("u1"), sameSection: await one.timetable("u2"), otherSection: await one.timetable("u3") };
    const two = await fresh();
    const newInstance = await two.timetable("u1");
    console.log("READCOST timetable " + JSON.stringify({ ...out, newInstance }));
    expect({ ...out, newInstance }).toEqual({ cold: 187, repeat: 82, sameSection: 82, otherSection: 177, newInstance: 98 });
    expect(out.cold).toBeLessThanOrEqual(185 + 2); // the original's cold request, plus the stored week's version + copy (lib/students/sectionWeekStore.ts)
  });

  it("payload sizes and the local cost of a lookup", async () => {
    world();
    const one = await fresh();
    await one.today("u1"); // stores sectionToday from its own reads
    await one.timetable("u1"); // stores sectionCore
    const core = cacheMode.store.get("sectionCore|c1|secA")!.json;
    const day = cacheMode.store.get("sectionToday|c1|secA|WED")!.json;
    const { reviveTimestamps } = await import("@/lib/students/sectionCore");
    const t0 = performance.now();
    for (let n = 0; n < 200; n++) reviveTimestamps(JSON.parse(day));
    const dayMs = (performance.now() - t0) / 200;
    const t1 = performance.now();
    for (let n = 0; n < 200; n++) reviveTimestamps(JSON.parse(core));
    const coreMs = (performance.now() - t1) / 200;
    console.log(`READCOST payload sectionCore=${core.length}B sectionToday=${day.length}B parse+revive sectionCore=${coreMs.toFixed(3)}ms sectionToday=${dayMs.toFixed(3)}ms`);
    expect(day.length).toBeLessThan(core.length);
    expect(core.length).toBeLessThan(2 * 1024 * 1024); // the Runtime Cache item limit
  });
});

describe("the college's live leaves (the substitution pool) with 280 leaves in force", () => {
  const withLeaves = () => {
    world({ substitution: true });
    for (let i = 0; i < 280; i++) {
      fake.seed(`colleges/c1/leaveRequests/bulk${i}`, {
        status: "APPROVED", uid: `b${i}`, employeeName: `Bulk ${i}`, periodSubstitutions: [],
        fromDate: Timestamp.fromDate(new Date("2026-12-16T00:00:00Z")), toDate: Timestamp.fromDate(new Date("2026-12-18T00:00:00Z")),
      });
    }
  };
  const run = async (dropPool: boolean) => {
    withLeaves();
    cacheMode.dropSets = dropPool ? ["substitutionPool|"] : [];
    const one = await fresh();
    const first = await one.today("u1");
    const two = await fresh(); // another server instance, while the fleet's cache is warm
    const newInstance = await two.today("u1");
    cacheMode.dropSets = [];
    return { first, newInstance };
  };

  it("a new server instance no longer reads the 280 leaves again", async () => {
    const before = await run(true); // as before: every instance builds its own pool
    const after = await run(false);
    console.log("READCOST leaves " + JSON.stringify({ before, after }));
    expect(after.first).toBe(before.first); // the first instance of the fleet reads the leaves once, as ever
    expect(before.newInstance - after.newInstance).toBe(281); // the 280 leaves and the one with the substitution
    expect(after.newInstance).toBe(6); // the student, the section, and the stored section week for the substitute
  });
});
