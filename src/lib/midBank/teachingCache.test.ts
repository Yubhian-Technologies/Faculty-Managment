import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// "Who teaches which Mid subject where" for read-only screens (the faculty Mid Question Bank list, progress, Assign card,
// Mid Marks overview) is one copy for every server instance: a new instance takes it from the fleet cache instead of
// reading sections, the semester's curriculum, subjects and teaching assignments again (1.12M reads on 29/12/2026).

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));

const C = "colleges/c1";
const D = { id: "d1", courseIds: ["co1"], year: 2, semester: 3, midNumber: 1 };
let fake: FakeFirestore;

function seed() {
  fake = new FakeFirestore({ latencyMs: 0 });
  const put = (path: string, data: Record<string, unknown>) => fake.seed(`${C}/${path}`, data);
  put("sections/secA", { courseId: "co1", year: 2, department: "CSE", name: "CSE-A" });
  put("sections/secB", { courseId: "co1", year: 2, department: "CSE", name: "CSE-B" });
  put("subjectSemesterAssignments/ssa1", { courseId: "co1", semester: 3, subjectId: "sub1", subjectName: "Physics", subjectCode: "PH" });
  put("subjects/sub1", { name: "Physics", code: "PH", type: "THEORY" });
  put("teachingAssignments/t1", { sectionId: "secA", subjectId: "sub1", subjectName: "Physics", subjectCode: "PH", facultyId: "f1", facultyName: "Asha" });
  put("teachingAssignments/t2", { sectionId: "secB", subjectId: "sub1", subjectName: "Physics", subjectCode: "PH", facultyId: "f2", facultyName: "Ravi" });
}

async function instance() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/midBank/server");
}

beforeEach(() => {
  seed();
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.gets = []; cacheMode.sets = [];
});

describe("Mid teaching rows: one copy for every server instance", () => {
  it("a new instance reads nothing for the same deadline, and gets the same rows", async () => {
    const one = await instance();
    const first = await one.bankTeachingForCached(asFirestore(fake), "c1", D);
    expect(first.map((r) => `${r.sectionName}:${r.facultyName}`).sort()).toEqual(["CSE-A:Asha", "CSE-B:Ravi"]);
    const before = fake.readCount;
    const two = await instance();
    expect(await two.bankTeachingForCached(asFirestore(fake), "c1", D)).toEqual(first);
    expect(await two.teachingForCached(asFirestore(fake), "c1", D)).toEqual(await one.teachingForCached(asFirestore(fake), "c1", D));
    const afterBank = fake.readCount - before;
    // The bank rows came from the fleet; only the first teachingFor (a different key) was read once.
    expect(cacheMode.keys.filter((k) => k.startsWith("midBankTeaching|c1|co1|2|3|m1")).length).toBeGreaterThanOrEqual(2);
    const three = await instance();
    const mark = fake.readCount;
    await three.bankTeachingForCached(asFirestore(fake), "c1", D);
    await three.teachingForCached(asFirestore(fake), "c1", D);
    expect(fake.readCount - mark).toBe(0);
    expect(afterBank).toBeGreaterThan(0);
  });

  it("keeps Mids, semesters and colleges apart", async () => {
    const one = await instance();
    await one.bankTeachingForCached(asFirestore(fake), "c1", D);
    await one.bankTeachingForCached(asFirestore(fake), "c1", { ...D, midNumber: 2 });
    await one.bankTeachingForCached(asFirestore(fake), "c1", { ...D, semester: 4 });
    expect(new Set(cacheMode.keys).size).toBe(3);
  });

  it("reads Firestore as before when the cache is unavailable", async () => {
    cacheMode.mode = "fail";
    const one = await instance();
    const rows = await one.bankTeachingForCached(asFirestore(fake), "c1", D);
    expect(rows).toHaveLength(2);
  });
});
