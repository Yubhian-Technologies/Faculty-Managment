import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// Documents read per request by GET student/me/dashboard, counted by FakeFirestore (one per document; an empty query is not
// counted here although Firestore bills it one read). Same world as the other student read-cost tests: section A with 44 slots.
// This file is the baseline for any change to the dashboard's caching: it prints READCOST lines and pins the figures.

let fake: FakeFirestore;
let caller = { uid: "u1", role: "STUDENT", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let removeContext: () => void;
let lastBody: unknown = null;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(WEDNESDAY); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

/** A new server instance: every in-memory cache starts empty; the fleet-wide cache (cacheMode.store) is kept. */
async function instance() {
  vi.resetModules();
  const GET = (await import("./route")).GET;
  return async (uid: string) => {
    caller = { ...caller, uid };
    const before = fake.readCount;
    const res = await GET(new Request("http://x/api/college/student/me/dashboard"));
    expect(res.status).toBe(200);
    lastBody = await res.json();
    const n = fake.readCount - before;
    await settleBackground(cacheMode);
    return n;
  };
}

function world(extraStudents = 0, substitution = false) {
  cacheMode.store.clear(); cacheMode.sets = []; cacheMode.gets = [];
  fake = new FakeFirestore({ latencyMs: 0 });
  seedStudentWorld(fake, { courseSubjects: 40, curriculumRows: 2, labSettings: "none", substitution });
  for (let i = 0; i < extraStudents; i++) {
    fake.seed(`colleges/c1/students/x${i}`, { uid: `ux${i}`, name: `Extra ${i}`, rollNumber: `X${i}`, department: "CSE", section: "A", year: 2, status: "REGULAR", labBatch: "Batch 1" });
  }
}

describe("read cost of the student dashboard", () => {
  it("one section: first student, a classmate, another section, a new server instance", async () => {
    world();
    const one = await instance();
    const out = { cold: await one("u1"), sameSection: await one("u2"), otherSection: await one("u3"), repeatSameStudent: await one("u1") };
    const two = await instance();
    const newInstance = await two("u1");
    console.log("READCOST dashboard " + JSON.stringify({ ...out, newInstance }));
    expect(out.cold).toBeGreaterThan(0);
  });

  it("many students of one section on one instance: does the section data stay cached?", async () => {
    world(300);
    const one = await instance();
    const first = await one("u1");
    const costs: number[] = [];
    for (let i = 0; i < 300; i++) costs.push(await one(`ux${i}`));
    const total = costs.reduce((a, b) => a + b, 0);
    const heavy = costs.filter((c) => c > 20).length;
    const lastHundred = costs.slice(200).reduce((a, b) => a + b, 0) / 100;
    const firstHundred = costs.slice(0, 100).reduce((a, b) => a + b, 0) / 100;
    console.log("READCOST dashboard 300 students " + JSON.stringify({ first, total, perStudent: +(total / 300).toFixed(1), heavyOpens: heavy, avgFirst100: firstHundred, avgLast100: lastHundred }));
    expect(total).toBeGreaterThan(0);
  });

  it("a new server instance takes the section timetable from the shared cache: fewer reads, the same answer", async () => {
    world();
    const one = await instance();
    const cold = await one("u1");
    const coldBody = JSON.stringify(lastBody);
    const two = await instance();
    const slotsBefore = fake.readCount;
    const newInstance = await two("u1");
    const newBody = JSON.stringify(lastBody);
    console.log("READCOST dashboard new instance with the shared section timetable " + JSON.stringify({ cold, newInstance }));
    expect(fake.readCount - slotsBefore).toBe(newInstance);
    expect(newInstance).toBeLessThan(cold);
    expect(newBody).toBe(coldBody);
    expect(cacheMode.sets.some((k) => k.startsWith("studentDashSlots|c1|"))).toBe(true);
  });

  it("a section with a leave substitute this week: a new instance takes the substitutes from the shared cache too", async () => {
    world(0, true);
    const one = await instance();
    const cold = await one("u1");
    const coldBody = JSON.stringify(lastBody);
    expect(coldBody).toContain("Sub Teacher");
    const two = await instance();
    const newInstance = await two("u1");
    console.log("READCOST dashboard new instance, section with a substitute " + JSON.stringify({ cold, newInstance }));
    expect(JSON.stringify(lastBody)).toBe(coldBody);
    expect(newInstance).toBeLessThanOrEqual(10);
    expect(cacheMode.sets.some((k) => k.startsWith("studentDashSubs|c1|"))).toBe(true);
  });
});
