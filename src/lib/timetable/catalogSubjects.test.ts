import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// An in-memory stand-in for the Vercel Runtime Cache with the same contract (ttl, tags, expireSharedTags).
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

import { withCurriculumSerial } from "@/lib/subjects/curriculumOrder";
import { getInChunks } from "@/lib/firestore/inQuery";
import { catalogKey, CATALOG_SUBJECTS_TTL_MS, expireCatalogSubjects, loadCatalogSubjects, subjectsWithSerials, type SubjectDoc } from "./catalogSubjects";

type Db = FirebaseFirestore.Firestore;
let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as Db;
const T0 = new Date("2026-12-15T05:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// REFERENCE: the route as it was - the catalog's subjects, the extras back-filled by id, then withCurriculumSerial over all of them.
async function legacySubjects(courseIds: string[], extraIds: string[], department?: string) {
  const collegeRef = db().collection("colleges").doc("c1");
  const docs = await getInChunks(courseIds, (chunk) => collegeRef.collection("subjects").where("courseId", "in", chunk));
  const byId = new Map<string, SubjectDoc>(docs.map((d) => [d.id, { id: d.id, ...(d.data() as object) }]));
  for (const id of extraIds) if (!byId.has(id)) { const s = await collegeRef.collection("subjects").doc(id).get(); if (s.exists) byId.set(id, { id, ...(s.data() as object) }); }
  return withCurriculumSerial(collegeRef, Array.from(byId.values()), department);
}
async function extrasOf(extraIds: string[], catalog: { subjects: SubjectDoc[] }): Promise<SubjectDoc[]> {
  const have = new Set(catalog.subjects.map((s) => s.id));
  const out: SubjectDoc[] = [];
  for (const id of extraIds) if (!have.has(id)) { const s = await db().collection("colleges").doc("c1").collection("subjects").doc(id).get(); if (s.exists) out.push({ id, ...(s.data() as object) }); }
  return out;
}

async function seed(seedNo: number) {
  fake = new FakeFirestore({ latencyMs: 0 });
  store.clear();
  const r = rng(seedNo);
  const col = (n: string) => db().collection("colleges").doc("c1").collection(n);
  const courses = ["c0", "c1", "c2"];
  const depts = ["CSE", "ECE", "MECH"];
  for (let i = 0; i < 40; i++) {
    const courseId = courses[Math.floor(r() * 3)];
    await col("subjects").doc(`s${i}`).set({ courseId, name: `Subject ${i}`, code: `S${i}`, type: r() < 0.5 ? "THEORY" : "PRACTICAL", year: 1 + Math.floor(r() * 4), createdAt: new Date("2026-01-01T00:00:00Z") });
    for (let k = 0; k < Math.floor(r() * 4); k++) {
      await col("subjectSemesterAssignments").doc(`a${i}_${k}`).set({
        subjectId: `s${i}`, courseId, department: depts[Math.floor(r() * 3)], semester: 1 + Math.floor(r() * 8),
        // valid positions, none, a non-number, and an inactive row
        ...(r() < 0.75 ? { serialNumber: Math.floor(r() * 30) } : r() < 0.5 ? { serialNumber: "x" as unknown as number } : {}),
        ...(r() < 0.15 ? { isActive: false } : {}),
      });
    }
  }
  // Subjects of another course (a feeder department) that a slot of the section names, with their own curriculum rows.
  for (let i = 0; i < 6; i++) {
    await col("subjects").doc(`x${i}`).set({ courseId: "feeder", name: `Feeder ${i}`, code: `X${i}`, type: "THEORY" });
    await col("subjectSemesterAssignments").doc(`xa${i}`).set({ subjectId: `x${i}`, courseId: "feeder", department: "BS", semester: 1, serialNumber: 40 + i });
  }
}

describe("the shared catalog gives the timetable exactly the subjects and positions it always had", () => {
  it("matches for randomised catalogs, departments, extras and unusable curriculum rows", async () => {
    for (let seedNo = 1; seedNo <= 20; seedNo++) {
      await seed(seedNo);
      const courseIds = ["c0", "c1", "c2"].slice(0, 1 + (seedNo % 3));
      const extraIds = ["x0", "x3", "x5", "does-not-exist"];
      for (const department of [undefined, "CSE", "ECE", "BS", "NOPE"]) {
        const catalog = await loadCatalogSubjects(db(), "c1", courseIds);
        const now = await subjectsWithSerials(db(), "c1", catalog, await extrasOf(extraIds, catalog), department);
        // The route sends JSON, so compare what is sent (a Date and its ISO string are the same on the wire).
        const wire = (v: unknown) => JSON.parse(JSON.stringify(v));
        expect(wire(now), `seed ${seedNo} dept ${department}`).toEqual(wire(await legacySubjects(courseIds, extraIds, department)));
      }
    }
  });

  it("answers an empty catalog (no subjects, no curriculum rows)", async () => {
    await seed(1);
    const catalog = await loadCatalogSubjects(db(), "c1", ["no-such-course"]);
    expect(catalog).toEqual({ subjects: [], serials: {} });
    expect(await subjectsWithSerials(db(), "c1", catalog, [], "CSE")).toEqual([]);
  });
});

describe("what it saves, and how it stays fresh", () => {
  const reads = async (fn: () => Promise<unknown>) => { const b = fake.readCount; await fn(); return fake.readCount - b; };
  beforeEach(async () => { await seed(4); vi.setSystemTime(T0); });

  it("the first call reads the catalog's subjects and curriculum rows; later calls read nothing", async () => {
    const first = await reads(() => loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]));
    expect(first).toBeGreaterThan(40);
    expect(await reads(() => loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]))).toBe(0);
  });

  it("a change shows after the writer expires it, and not before (the TTL is the bound)", async () => {
    await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]);
    await db().collection("colleges").doc("c1").collection("subjects").doc("s1").update({ name: "Renamed" });
    const before = (await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"])).subjects.find((s) => s.id === "s1");
    expect(before?.name).toBe("Subject 1");
    expireCatalogSubjects("c1");
    expect((await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"])).subjects.find((s) => s.id === "s1")?.name).toBe("Renamed");
  });

  it("a curriculum change (a new position) shows after the expiry", async () => {
    const col = db().collection("colleges").doc("c1").collection("subjectSemesterAssignments");
    await col.doc("fresh").set({ subjectId: "s2", courseId: "c0", department: "CSE", semester: 1, serialNumber: 0 });
    const c1 = await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]);
    const before = c1.serials["s2"]?.all;
    await col.doc("fresh").update({ serialNumber: -5 });
    expect((await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"])).serials["s2"]?.all).toBe(before);
    expireCatalogSubjects("c1");
    expect((await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"])).serials["s2"]?.all).toBe(-5);
  });

  it("the entry ends after 5 minutes on its own", async () => {
    await loadCatalogSubjects(db(), "c1", ["c0"]);
    vi.setSystemTime(new Date(T0.getTime() + CATALOG_SUBJECTS_TTL_MS + 1000));
    expect(await reads(() => loadCatalogSubjects(db(), "c1", ["c0"]))).toBeGreaterThan(0);
  });

  it("is kept per college and per set of courses; expiring one college leaves the other", async () => {
    expect(catalogKey("c1", ["a", "b"])).toBe(catalogKey("c1", ["b", "a"]));
    expect(catalogKey("c1", ["a"])).not.toBe(catalogKey("c1", ["a", "b"]));   // a course joining the catalog is a new key
    expect(catalogKey("c1", ["a"])).not.toBe(catalogKey("c2", ["a"]));
    await loadCatalogSubjects(db(), "c1", ["c0"]);
    const other = [...store.keys()];
    await db().collection("colleges").doc("c2").collection("subjects").doc("only-c2").set({ courseId: "c0", name: "Other college" });
    const c2 = await loadCatalogSubjects(db(), "c2", ["c0"]);
    expect(c2.subjects.map((s) => s.name)).toEqual(["Other college"]);
    expect(store.size).toBe(other.length + 1);
    expireCatalogSubjects("c2");
    expect(store.size).toBe(other.length);
    expect((await loadCatalogSubjects(db(), "c1", ["c0"])).subjects.some((s) => s.name === "Other college")).toBe(false);
  });

  it("when the curriculum positions cannot be read the page still gets its subjects, and nothing is kept", async () => {
    const real = db().collection("colleges").doc("c1").collection("subjectSemesterAssignments");
    const proto = Object.getPrototypeOf(real) as { where: (...a: unknown[]) => unknown };
    const original = proto.where;
    proto.where = function (this: unknown, field: unknown, op: unknown, value: unknown) {
      if (field === "subjectId" && op === "in") throw new Error("down");
      return original.call(this, field, op, value);
    };
    try {
      const degraded = await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]);
      expect(degraded.subjects.length).toBeGreaterThan(0);
      expect(degraded.serials).toEqual({});
      expect(store.size).toBe(0);
    } finally { proto.where = original; }
    const healthy = await loadCatalogSubjects(db(), "c1", ["c0", "c1", "c2"]);
    expect(Object.keys(healthy.serials).length).toBeGreaterThan(0);
  });
});
