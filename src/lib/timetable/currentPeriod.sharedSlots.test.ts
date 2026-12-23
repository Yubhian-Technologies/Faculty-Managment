import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { settleBackground, startRequestScope } from "@/test-support/fleetCacheMock";

// getFacultyPeriodsForDate(..., { sharedSlots: true }): the display callers (Missed Classes list, Adjust a Class options,
// Attendance Completion, HOD / Principal dashboards) take the person's slots from the fleet-shared list
// (lib/timetable/facultySlots.ts) instead of one query per day. The answer must be exactly the live one; the write
// gates (checkFacultyPeriodWindow, checkLatePeriod, createAdjustment) never use it.

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

const C = "colleges/c1";
const TUE = "2026-10-06";
const MON = "2026-10-05";
const SUN = "2026-10-04";

let fake: FakeFirestore;
let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

const db = () => asFirestore(fake);
const slot = (id: string, data: object) =>
  fake.seed(`${C}/timetableSlots/${id}`, { assignmentId: "a1", sectionId: "sec1", subjectId: "sub1", subjectName: "Chemistry", courseId: "co1", year: 2, ...data });

async function fresh() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/timetable/currentPeriod");
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-10-06T03:00:00Z"));
  fake = new FakeFirestore({ latencyMs: 0 });
  fake.seed(`${C}/courseYearTimings/co1_year2`, {
    courseId: "co1", year: 2, collegeEndTime: "16:00",
    periods: [1, 2, 3, 4].map((p) => ({ period: p, startTime: `${String(8 + p).padStart(2, "0")}:00`, endTime: `${String(9 + p).padStart(2, "0")}:00` })),
  });
  slot("t1", { facultyId: "f1", day: "TUE", periodNumber: 1 });
  slot("t2", { facultyId: "f1", day: "TUE", periodNumber: 3, assignmentId: "a2", subjectId: "sub2", subjectName: "Physics" });
  slot("m1", { facultyId: "f1", day: "MON", periodNumber: 2 });
  slot("crt", { facultyId: "f1", day: "TUE", periodNumber: 4, kind: "CRT" });
  slot("other", { facultyId: "f2", day: "TUE", periodNumber: 2 });
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.tags = []; cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = []; cacheMode.expired = [];
});

const ids = (list: { slot: { id: string } }[]) => list.map((p) => p.slot.id);

describe("getFacultyPeriodsForDate with the shared slot list", () => {
  it("gives exactly the live answer: each day, overlays on request, a Sunday, another person", async () => {
    const { getFacultyPeriodsForDate } = await fresh();
    for (const [date, who, opts] of [
      [TUE, "f1", {}], [MON, "f1", {}], [SUN, "f1", {}], [TUE, "f2", {}], [TUE, "f1", { includeOverlays: true }], [TUE, "nobody", {}],
    ] as const) {
      const live = await getFacultyPeriodsForDate(db(), "c1", who, date, new Map(), { ...opts });
      const shared = await getFacultyPeriodsForDate(db(), "c1", who, date, new Map(), { ...opts, sharedSlots: true });
      expect(shared, `${who} ${date} ${JSON.stringify(opts)}`).toEqual(live);
    }
    const tue = await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true });
    expect(ids(tue)).toEqual(["t1", "t2"]); // the CRT overlay stays out unless asked for
  });

  it("several days of one person, and a new server instance, read the slots once for the fleet", async () => {
    const one = await fresh();
    const liveStart = fake.readCount;
    await one.getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map());
    await one.getFacultyPeriodsForDate(db(), "c1", "f1", MON, new Map());
    const liveReads = fake.readCount - liveStart;

    const two = await fresh();
    await two.getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true }); // fills the shared list
    await settleBackground(cacheMode);
    const three = await fresh(); // another instance: its memory is empty, the fleet copy is warm
    const start = fake.readCount;
    await three.getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true });
    await three.getFacultyPeriodsForDate(db(), "c1", "f1", MON, new Map(), { sharedSlots: true });
    const sharedReads = fake.readCount - start;
    // The live path read t1, t2, crt (TUE) and m1 (MON) as slot documents; the warm shared path reads none of them.
    expect(liveReads - sharedReads).toBe(4);
  });

  it("a slot writer's expire shows the change at once", async () => {
    const { getFacultyPeriodsForDate } = await fresh();
    const { expireFacultySlots } = await import("@/lib/timetable/facultySlots");
    expect(ids(await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true }))).toEqual(["t1", "t2"]);
    await settleBackground(cacheMode);
    slot("t3", { facultyId: "f1", day: "TUE", periodNumber: 2 });
    expireFacultySlots("c1");
    expect(ids(await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true }))).toEqual(["t1", "t3", "t2"]);
  });

  it("the write gates stay live: a slot added without an expire is seen by them, not by the shared list", async () => {
    const { getFacultyPeriodsForDate, checkFacultyPeriodWindow } = await fresh();
    await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true });
    await settleBackground(cacheMode);
    slot("t3", { facultyId: "f1", day: "TUE", periodNumber: 2, assignmentId: "a3" }); // e.g. a script: no expire
    expect(ids(await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true }))).toEqual(["t1", "t2"]);
    expect(ids(await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map()))).toEqual(["t1", "t3", "t2"]);
    // 10:30 IST on TUE: period 2 is running - the gate finds the new slot.
    const check = await checkFacultyPeriodWindow(db(), "c1", "f1", "a3", TUE, new Date("2026-10-06T05:00:00Z"));
    expect(check).toMatchObject({ ok: true, slot: { id: "t3" } });
  });

  it("a cache that fails reads Firestore and still gives the live answer", async () => {
    cacheMode.mode = "fail";
    const { getFacultyPeriodsForDate } = await fresh();
    const live = await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map());
    expect(await getFacultyPeriodsForDate(db(), "c1", "f1", TUE, new Map(), { sharedSlots: true })).toEqual(live);
  });
});
