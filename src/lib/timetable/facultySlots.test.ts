import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// lib/timetable/facultySlots.ts: one faculty member's timetable slots, shared by every viewer of that person.

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let fake: FakeFirestore;
let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

const db = () => asFirestore(fake);
const slot = (id: string, facultyId: string, day: string, periodNumber: number, extra: object = {}) =>
  fake.seed(`colleges/c1/timetableSlots/${id}`, { facultyId, day, periodNumber, sectionId: "secA", subjectId: "m1", semester: 3, createdAt: Timestamp.fromDate(new Date("2026-08-01T00:00:00Z")), ...extra });

async function loader() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/timetable/facultySlots");
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-16T05:00:00Z"));
  fake = new FakeFirestore({ latencyMs: 0 });
  slot("s1", "f1", "MON", 1); slot("s2", "f1", "TUE", 2); slot("s3", "f1", "WED", 3, { semester: 2 });
  slot("t1", "f2", "MON", 1);
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.tags = []; cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = []; cacheMode.expired = [];
});

describe("loadFacultySlots", () => {
  it("reads exactly the person's slots (every day, every semester), none of anybody else's", async () => {
    const { loadFacultySlots } = await loader();
    const out = await loadFacultySlots(db(), "c1", "f1");
    expect(out.map((s) => s.id).sort()).toEqual(["s1", "s2", "s3"]);
    expect(out.every((s) => s.facultyId === "f1")).toBe(true);
  });

  it("a second request, here or on another server instance, reads nothing from Firestore", async () => {
    const one = await loader();
    await one.loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    const before = fake.readCount;
    expect((await one.loadFacultySlots(db(), "c1", "f1")).length).toBe(3);
    const two = await loader(); // a new instance: its own memory is empty, the fleet copy is warm
    expect((await two.loadFacultySlots(db(), "c1", "f1")).length).toBe(3);
    expect(fake.readCount).toBe(before);
  });

  it("uses the documented key and tag, and stores in the background", async () => {
    const { loadFacultySlots, facultySlotsKey, facultySlotsTag } = await loader();
    await loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([facultySlotsKey("c1", "f1")]);
    expect(facultySlotsKey("c1", "f1")).toBe("facultySlots|c1|f1");
    expect(facultySlotsTag("c1")).toBe("facultySlots:c1");
    // Kept 10 minutes: safe because every writer of timetableSlots expires it (facultySlotsWriters.inventory.test.ts).
    const stored = cacheMode.store.get(facultySlotsKey("c1", "f1"))!;
    expect(stored.exp - Date.now()).toBe(10 * 60_000);
  });

  it("a copy that went through JSON gives Timestamps back and equals the live read", async () => {
    const one = await loader();
    const live = await one.loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    const two = await loader();
    const cached = await two.loadFacultySlots(db(), "c1", "f1");
    expect((cached[0] as unknown as { createdAt: Timestamp }).createdAt).toBeInstanceOf(Timestamp);
    expect(cached).toEqual(live);
  });

  it("two people never share an entry, and two colleges never share one", async () => {
    const { loadFacultySlots } = await loader();
    await loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    expect((await loadFacultySlots(db(), "c1", "f2")).map((s) => s.id)).toEqual(["t1"]);
    expect(await loadFacultySlots(db(), "c2", "f1")).toEqual([]);
  });

  it("a person with no slots is cached as an empty list (no repeated reads)", async () => {
    const { loadFacultySlots } = await loader();
    expect(await loadFacultySlots(db(), "c1", "nobody")).toEqual([]);
    await settleBackground(cacheMode);
    const before = fake.readCount;
    expect(await loadFacultySlots(db(), "c1", "nobody")).toEqual([]);
    expect(fake.readCount).toBe(before);
  });

  it("concurrent callers of one instance share one read", async () => {
    const { loadFacultySlots } = await loader();
    const before = fake.readCount;
    await Promise.all([loadFacultySlots(db(), "c1", "f1"), loadFacultySlots(db(), "c1", "f1"), loadFacultySlots(db(), "c1", "f1")]);
    expect(fake.readCount - before).toBe(3);
  });

  it("fresh reads Firestore and neither reads nor writes the cache", async () => {
    const { loadFacultySlots } = await loader();
    await loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    cacheMode.gets = []; cacheMode.sets = [];
    const before = fake.readCount;
    slot("s4", "f1", "THU", 4);
    expect((await loadFacultySlots(db(), "c1", "f1", { fresh: true })).length).toBe(4);
    expect(fake.readCount - before).toBe(4);
    expect(cacheMode.gets).toEqual([]);
    expect(cacheMode.sets).toEqual([]);
  });

  it("an entry that is another person's, malformed or of an older shape is not used: the data is read again", async () => {
    const { loadFacultySlots, facultySlotsKey } = await loader();
    cacheMode.store.set(facultySlotsKey("c1", "f1"), { exp: Date.now() + 60_000, json: JSON.stringify([{ id: "x", day: "MON", periodNumber: 1, facultyId: "f2" }]) });
    expect((await loadFacultySlots(db(), "c1", "f1")).map((s) => s.id).sort()).toEqual(["s1", "s2", "s3"]);
    const two = await loader();
    cacheMode.store.set(facultySlotsKey("c1", "f1"), { exp: Date.now() + 60_000, json: JSON.stringify([{ id: "x", day: 5 }]) });
    expect((await two.loadFacultySlots(db(), "c1", "f1")).length).toBe(3);
  });

  it.each(["fail", "garbage", "throws", "hang"] as const)("a cache that is %s never fails the request: it reads Firestore", async (mode) => {
    cacheMode.mode = mode;
    const { loadFacultySlots } = await loader();
    const p = loadFacultySlots(db(), "c1", "f1");
    await vi.advanceTimersByTimeAsync(300);
    expect((await p).length).toBe(3);
  });

  it("ids containing | are never cached", async () => {
    const { loadFacultySlots } = await loader();
    await loadFacultySlots(db(), "c1", "a|b");
    expect(cacheMode.gets).toEqual([]);
  });
});

describe("expireFacultySlots (the writers)", () => {
  it("the next request after a write reads Firestore again, here and for the fleet", async () => {
    const one = await loader();
    await one.loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    slot("s4", "f1", "THU", 4);
    one.expireFacultySlots("c1");
    expect(cacheMode.expired).toContain("facultySlots:c1");
    expect(cacheMode.store.size).toBe(0);
    expect((await one.loadFacultySlots(db(), "c1", "f1")).length).toBe(4);
  });

  it("never throws", async () => {
    const { expireFacultySlots } = await loader();
    expect(() => expireFacultySlots("c1")).not.toThrow();
  });
});

describe("the elective lookup of the same request (facultyElectiveSlots)", () => {
  it("reuses the person's slots: it reads no timetable slot again, and a live (fresh) lookup does", async () => {
    const { loadFacultySlots } = await loader();
    const { facultyElectiveSlots } = await import("@/lib/openElectives/slotQueries");
    await loadFacultySlots(db(), "c1", "f1");
    await settleBackground(cacheMode);
    const base = fake.readCount;
    await facultyElectiveSlots(db(), "c1", "f1", null);
    const shared = fake.readCount - base; // the college's academic year only
    const b2 = fake.readCount;
    await facultyElectiveSlots(db(), "c1", "f1", null, { fresh: true });
    expect(fake.readCount - b2 - shared).toBe(3); // the three slots of f1
  });
});
