import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// GET /api/college/timetable-slots: the college's subjects + their curriculum positions (about 1,900 documents for a catalog
// entry) used to be read on every call; they are now kept 5 minutes and expired by the subject / curriculum writers.

const store = new Map<string, { at: number; value: unknown; ttl: number; tags: string[] }>();
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (key: string, ttlMs: number, load: () => Promise<unknown>, tags: string[] = []) => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return JSON.parse(JSON.stringify(hit.value));
    const value = await load();
    store.set(key, { at: Date.now(), value: JSON.parse(JSON.stringify(value)), ttl: ttlMs, tags });
    return value;
  },
  expireSharedTags: (tags: string[]) => { for (const [k, v] of store) if (v.tags.some((t) => tags.includes(t))) store.delete(k); },
}));

let fake: FakeFirestore;
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u1", role: "PRINCIPAL", collegeId: "c1", email: "p@x" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/leave/periodCoverage", () => ({
  getActiveSubstitutionsForDates: async () => [],
  currentWeekDateKeys: () => ["2026-12-14"],
}));
vi.mock("@/lib/college/semester", () => ({
  resolveRequestedSemester: async () => ({ ok: true, semester: 1 }),
  resolveSectionCurrentSemester: async () => 1,
  matchesCurrentSemester: () => true,
}));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));

import { GET } from "./route";

const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
const T0 = new Date("2026-12-15T05:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

async function seed() {
  fake = new FakeFirestore({ latencyMs: 0 });
  store.clear();
  const col = (n: string) => db().collection("colleges").doc("c1").collection(n);
  await col("courses").doc("crs1").set({ name: "B.Tech", catalogId: "cat1", department: "CSE" });
  await col("courses").doc("crs2").set({ name: "B.Tech", catalogId: "cat1", department: "ECE" });
  await col("sections").doc("sec1").set({ courseId: "crs1", year: 1, department: "CSE", name: "CSE-A" });
  for (let i = 0; i < 6; i++) {
    await col("subjects").doc(`s${i}`).set({ courseId: i % 2 ? "crs1" : "crs2", name: `Subject ${i}`, code: `C${i}`, type: "THEORY" });
    await col("subjectSemesterAssignments").doc(`a${i}`).set({ subjectId: `s${i}`, departmentName: "CSE", serialNumber: 6 - i, isActive: true });
  }
}
const get = async () => { const res = await GET(new Request("http://x/api/college/timetable-slots?sectionId=sec1")); expect(res.status).toBe(200); return (await res.json()) as { subjects: { id: string; name: string; curriculumSerial?: number }[] }; };
const readsOf = async (fn: () => Promise<unknown>) => { const b = fake.readCount; await fn(); return fake.readCount - b; };

describe("GET timetable-slots keeps the catalog's subjects for 5 minutes", () => {
  beforeEach(async () => { vi.setSystemTime(T0); await seed(); });

  it("the second call reads far less and answers the same", async () => {
    let first!: Awaited<ReturnType<typeof get>>;
    const r1 = await readsOf(async () => { first = await get(); });
    let second!: Awaited<ReturnType<typeof get>>;
    const r2 = await readsOf(async () => { second = await get(); });
    expect(second).toEqual(first);
    expect(first.subjects).toHaveLength(6);
    expect(r1 - r2).toBeGreaterThanOrEqual(12); // 6 subjects + 6 curriculum rows are not read again
  });

  it("a subject change is seen once its writer expires the copy, and after 5 minutes without one", async () => {
    const before = await get();
    await db().collection("colleges").doc("c1").collection("subjects").doc("s0").update({ name: "Renamed" });
    expect((await get()).subjects.find((s) => s.id === "s0")?.name).toBe(before.subjects.find((s) => s.id === "s0")?.name);
    vi.setSystemTime(new Date(T0.getTime() + 5 * 60_000 + 1000));
    expect((await get()).subjects.find((s) => s.id === "s0")?.name).toBe("Renamed");
  });
});

describe("GET timetable-slots: a week view takes the section's stored copy, an editor reads the slots", () => {
  const slotsOf = async (query: string) => {
    const res = await GET(new Request(`http://x/api/college/timetable-slots?sectionId=sec1${query}`));
    return ((await res.json()) as { slots: { id: string }[] }).slots;
  };

  it("same slots, fewer reads; an editor sees a change nothing has announced yet", async () => {
    vi.setSystemTime(T0);
    await seed();
    const slots = db().collection("colleges").doc("c1").collection("timetableSlots");
    for (let i = 0; i < 40; i++) await slots.doc(`t${i}`).set({ sectionId: "sec1", subjectId: "s1", assignmentId: "x", day: "MON", periodNumber: i });
    const live = await slotsOf("");
    expect(live).toHaveLength(40);
    expect(await slotsOf("&week=2026-12-14")).toEqual(live); // builds the copy
    const editor = await readsOf(() => slotsOf(""));
    const view = await readsOf(() => slotsOf("&week=2026-12-14"));
    expect(editor - view).toBe(38); // 2 documents instead of 40
    await slots.doc("t0").delete();
    expect(await slotsOf("")).toHaveLength(39);
  });
});

describe("every subject / curriculum writer expires the copy after its write", () => {
  const base = "src/app/api/college/";
  const writers = [
    "subjects/route.ts", "subjects/import/route.ts", "subjects/[id]/route.ts", "subjects/[id]/parts/route.ts", "subjects/[id]/rename/route.ts",
    "subjects/rename-jobs/[jobId]/route.ts", "subjects/[id]/syllabus/route.ts", "subjects/owner-department/route.ts", "subjects/own-branch-papers/route.ts",
    "subject-semester-assignments/assign-by-code/route.ts", "subject-semester-assignments/route.ts",
  ];
  it.each(writers)("%s", (file) => {
    const src = readFileSync(`${base}${file}`, "utf8");
    expect(src).toContain("expireCatalogSubjects(");
    // After the write, never before it: the expiry is chained on the call or sits in a finally.
    expect(src).toMatch(/\.finally\(\(\) => (\{ if \(.*\) )?expireCatalogSubjects|finally \{ expireCatalogSubjects/);
  });
});
