import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// lib/students/sectionRosterCache.ts: the fleet-shared layer behind the per-instance roster cache.

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string; tags?: string[] }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let fake: FakeFirestore;
let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

const ref = () => asFirestore(fake).collection("colleges").doc("c1") as unknown as FirebaseFirestore.DocumentReference;
const stu = (id: string, over: object = {}) =>
  fake.seed(`colleges/c1/students/${id}`, { department: "CSE", section: "A", year: 2, courseId: "btech", status: "REGULAR", name: id.toUpperCase(), rollNumber: `R${id}`, aadhar: "SECRET", dateOfJoining: "2026-08-01", ...over });
const identity = { department: "CSE", sectionName: "A", year: 2, courseId: "btech" };

async function loader() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/students/sectionRosterCache");
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-16T05:00:00Z"));
  fake = new FakeFirestore({ latencyMs: 0 });
  stu("a"); stu("b", { status: "DETAINED" }); stu("x", { section: "B" });
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.tags = []; cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = []; cacheMode.expired = [];
});

describe("shared section roster", () => {
  it("another server instance reads no student from Firestore once one instance has loaded the roster", async () => {
    const one = await loader();
    expect((await one.fetchSectionStudentsCached(ref(), identity)).map((s) => s.id).sort()).toEqual(["a", "b"]);
    await settleBackground(cacheMode);
    const before = fake.readCount;
    const two = await loader(); // empty memory, warm fleet
    const got = await two.fetchSectionStudentsCached(ref(), identity);
    expect(fake.readCount).toBe(before);
    expect(got.map((s) => [s.id, s.name, s.rollNumber, s.status, (s as { dateOfJoining?: string }).dateOfJoining]).sort()).toEqual([
      ["a", "A", "Ra", "REGULAR", "2026-08-01"], ["b", "B", "Rb", "DETAINED", "2026-08-01"],
    ]);
  });

  it("stores only the fields the callers read, under the documented key and the students tag", async () => {
    const m = await loader();
    await m.fetchSectionStudentsCached(ref(), identity);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([m.sectionRosterKey("c1", identity)]);
    expect(m.sectionRosterKey("c1", identity)).toBe("sectionRoster|c1/CSE/A/2/btech//");
    expect([...cacheMode.store.values()][0].tags).toEqual(["students:c1"]);
    const stored = [...cacheMode.store.values()][0].json;
    expect(stored).not.toContain("SECRET");
    expect(stored).not.toContain("aadhar");
  });

  it("different college, section, lab batch or counsellor never share an entry", async () => {
    const m = await loader();
    const keys = new Set([
      m.sectionRosterKey("c1", identity), m.sectionRosterKey("c2", identity),
      m.sectionRosterKey("c1", { ...identity, sectionName: "B" }),
      m.sectionRosterKey("c1", { ...identity, labBatch: "B1" }),
      m.sectionRosterKey("c1", { ...identity, counsellorUid: "u1" }),
    ]);
    expect(keys.size).toBe(5);
  });

  it("invalidating expires the students tag and drops this instance's copies, so the next read is live", async () => {
    const m = await loader();
    await m.fetchSectionStudentsCached(ref(), identity);
    await settleBackground(cacheMode);
    await fake.collection("colleges").doc("c1").collection("students").doc("b").update({ section: "" });
    m.invalidateSectionRosterCache("c1");
    expect(cacheMode.expired.flat()).toContain("students:c1");
    cacheMode.store.clear(); // what the tag expiry does for the fleet
    expect((await m.fetchSectionStudentsCached(ref(), identity)).map((s) => s.id)).toEqual(["a"]);
  });

  it.each(["fail", "garbage", "throws", "hang"] as const)("a %s cache reads Firestore as before", async (mode) => {
    const m = await loader();
    cacheMode.mode = mode;
    expect((await m.fetchSectionStudentsCached(ref(), identity)).map((s) => s.id).sort()).toEqual(["a", "b"]);
  });

  it("an entry that belongs to another roster or is malformed is not used", async () => {
    const m = await loader();
    cacheMode.store.set(m.sectionRosterKey("c1", identity), { exp: Date.now() + 60_000, json: JSON.stringify({ v: 1, key: "c1/CSE/B/2/btech//", students: [{ id: "zzz" }] }) });
    expect((await m.fetchSectionStudentsCached(ref(), identity)).map((s) => s.id).sort()).toEqual(["a", "b"]);
    const n = await loader();
    cacheMode.store.set(n.sectionRosterKey("c1", identity), { exp: Date.now() + 60_000, json: JSON.stringify({ v: 1, key: "c1/CSE/A/2/btech//", students: [{ id: 5 }] }) });
    expect((await n.fetchSectionStudentsCached(ref(), identity)).map((s) => s.id).sort()).toEqual(["a", "b"]);
  });

  it("a section name containing the key separator is never shared", async () => {
    const m = await loader();
    fake.seed("colleges/c1/students/p", { department: "CSE", section: "A|B", year: 2, courseId: "btech", status: "REGULAR", name: "P", rollNumber: "Rp" });
    const id = { ...identity, sectionName: "A|B" };
    expect((await m.fetchSectionStudentsCached(ref(), id)).map((s) => s.id)).toEqual(["p"]);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([]);
  });
});
