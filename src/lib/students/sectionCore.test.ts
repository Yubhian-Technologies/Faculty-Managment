import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { resolveCurrentSemester } from "@/lib/college/semester";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { reviveTimestamps, sectionCoreKey, sectionCoreTag, SECTION_CORE_TTL_MS } from "@/lib/students/sectionCore";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";
import type { Section } from "@/types";

// lib/students/sectionCore.ts: the section-level data shared by student/me/today and student/me/timetable.

const cacheMode = vi.hoisted(() => ({ mode: "real" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let fake: FakeFirestore;
let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

const sectionA = { id: "secA", courseId: "cCSE", year: 2 } as unknown as Section & { id: string };
const sectionB = { id: "secB", courseId: "cCSE", year: 2 } as unknown as Section & { id: string };
const sectionBS = { id: "secBS", courseId: "cBSE", year: 1 } as unknown as Section & { id: string };
const db = () => asFirestore(fake);

async function loader() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/students/sectionCore");
}

/** What `expireFacultySlots` does after a real write: the stored section week is out of date. */
const slotsChanged = () => db().collection("colleges").doc("c1").collection("readModels").doc("timetableVersion").set({ version: FieldValue.increment(1) }, { merge: true });

describe("reviveTimestamps", () => {
  it("turns { _seconds, _nanoseconds } back into a Timestamp, anywhere in the value, without touching the input", () => {
    const input = { a: { _seconds: 1782864000, _nanoseconds: 5 }, list: [{ at: { _seconds: 10, _nanoseconds: 0 } }], keep: "x", n: 3, nothing: null };
    const frozen = JSON.stringify(input);
    const out = reviveTimestamps(input) as unknown as { a: Timestamp; list: { at: Timestamp }[]; keep: string };
    expect(out.a).toBeInstanceOf(Timestamp);
    expect(out.a.seconds).toBe(1782864000);
    expect(out.a.nanoseconds).toBe(5);
    expect(out.list[0].at).toBeInstanceOf(Timestamp);
    expect(out.keep).toBe("x");
    expect(JSON.stringify(input)).toBe(frozen); // never changed
    expect(out).not.toBe(input);
  });

  it("leaves real Timestamps, Dates and look-alike objects with other keys alone", () => {
    const t = Timestamp.fromDate(new Date("2026-01-01T00:00:00Z"));
    const d = new Date("2026-02-02T00:00:00Z");
    const out = reviveTimestamps({ t, d, odd: { _seconds: 1, _nanoseconds: 2, extra: true }, text: { _seconds: "1", _nanoseconds: 2 } }) as Record<string, unknown>;
    expect(out.t).toBe(t);
    expect(out.d).toBe(d);
    expect(out.odd).toEqual({ _seconds: 1, _nanoseconds: 2, extra: true });
    expect(out.text).toEqual({ _seconds: "1", _nanoseconds: 2 });
  });
});

describe("the timing through JSON (the Runtime Cache)", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); seedStudentWorld(fake); cacheMode.mode = "real"; cacheMode.store.clear(); });

  it("a plain JSON copy of a timing resolves every semester as ended; a revived one resolves like the live timing", async () => {
    const { loadSectionCore } = await loader();
    const live = (await loadSectionCore(db(), "c1", sectionA)).timing!;
    expect(resolveCurrentSemester(live)).toBe(3);
    const json = JSON.parse(JSON.stringify(live));
    expect(resolveCurrentSemester(json)).toBe(-1); // the hazard this loader exists to avoid
    expect(resolveCurrentSemester(reviveTimestamps(json))).toBe(3);
  });

  it("what the loader returns from a JSON cache resolves like the live timing, and serializes to the same JSON", async () => {
    cacheMode.mode = "json";
    const { loadSectionCore } = await loader();
    const first = await loadSectionCore(db(), "c1", sectionA); // read live, stored as JSON
    const second = await loadSectionCore(db(), "c1", sectionA); // served from the JSON copy
    expect(resolveCurrentSemester(first.timing)).toBe(3);
    expect(resolveCurrentSemester(second.timing)).toBe(3);
    expect(second.timing!.semesters![0].startDate).toBeInstanceOf(Timestamp);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(second).toEqual(first);
  });
});

describe("loadSectionCore", () => {
  beforeEach(() => {
    vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); seedStudentWorld(fake, { labSettings: "split", courseSubjects: 12 });
    cacheMode.mode = "real"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.tags = []; cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = [];
  });
  const COLD = 1 + 1 + 1 + 2 + 44 + 12 + 2; // course, timing, settings, the stored week's version + copy (none yet), 44 slots, 12 subjects, 2 lab settings (an empty academicSessions query reads 0 here, 1 in Firestore)

  it("holds the section's course, timing, academic year, every slot, the course's subjects and the section's lab settings", async () => {
    const { loadSectionCore } = await loader();
    const core = await loadSectionCore(db(), "c1", sectionA);
    expect(core.course).toMatchObject({ id: "cCSE", name: "B.Tech" });
    expect(core.timing).toMatchObject({ courseId: "cCSE", year: 2 });
    expect(core.academicYear).toBe("2026-27");
    expect(core.slots).toHaveLength(44); // 6 days x 7 + the other semester's and the older year's slot (this loader filters nothing)
    expect(core.slots.every((s) => s.sectionId === "secA")).toBe(true);
    expect(core.subjects.map((s) => s.id).sort()).toEqual(["l1", "l2", "m1", "m2", "m3", "m4", "x10", "x11", "x6", "x7", "x8", "x9"]);
    expect(core.labSettings.map((l) => l.id).sort()).toEqual(["secA_l1", "secA_l2"]); // secB's setting is not here
  });

  it("uses the documented key, tag and TTL: looked up by key, stored in the background with the tag", async () => {
    cacheMode.mode = "json";
    const { loadSectionCore } = await loader();
    await loadSectionCore(db(), "c1", sectionA);
    expect(cacheMode.gets).toEqual(["sectionCore|c1|secA"]);
    expect(cacheMode.background).toHaveLength(1); // registered with after() before the call returned
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual(["sectionCore|c1|secA"]);
    const entry = cacheMode.store.get("sectionCore|c1|secA")!;
    expect(entry.exp - Date.now()).toBe(60_000);
    expect(sectionCoreKey("c1", "secA")).toBe("sectionCore|c1|secA");
    expect(sectionCoreTag("c1")).toBe("sectionCore:c1");
    expect(SECTION_CORE_TTL_MS).toBe(60_000);
  });

  it("keys cannot collide across colleges or sections, and nothing of one is served to another", async () => {
    cacheMode.mode = "json";
    seedStudentWorld(fake, { college: "c2", label: "Other ", courseSubjects: 7 });
    const { loadSectionCore } = await loader();
    const a1 = await loadSectionCore(db(), "c1", sectionA);
    const a2 = await loadSectionCore(db(), "c2", sectionA);
    const b1 = await loadSectionCore(db(), "c1", sectionB);
    const bs = await loadSectionCore(db(), "c1", sectionBS);
    await settleBackground(cacheMode);
    expect(a1.subjects.length).toBe(12);
    expect(a2.subjects.length).toBe(7); // the other college's own subjects
    expect(a2.slots[0].subjectName.startsWith("Other ")).toBe(true);
    expect(a1.slots[0].subjectName.startsWith("Other ")).toBe(false);
    expect(b1.slots.every((s) => s.sectionId === "secB")).toBe(true);
    expect(b1.labSettings.map((l) => l.id)).toEqual(["secB_l1"]);
    expect(bs.course?.id).toBe("cBSE");
    expect(bs.timing).toMatchObject({ courseId: "cBS" }); // inherited from the parent department's row
    expect(new Set(cacheMode.sets).size).toBe(4);
  });

  it("concurrent requests for different sections and colleges each load their own and never mix", async () => {
    cacheMode.mode = "json";
    seedStudentWorld(fake, { college: "c2", label: "Other ", courseSubjects: 7 });
    const { loadSectionCore } = await loader();
    const jobs: [string, Section & { id: string }][] = [["c1", sectionA], ["c1", sectionB], ["c2", sectionA], ["c1", sectionBS], ["c1", sectionA], ["c2", sectionA]];
    const out = await Promise.all(jobs.map(([c, sec]) => loadSectionCore(db(), c, sec)));
    expect(out.map((o) => (o.slots[0].sectionId))).toEqual(["secA", "secB", "secA", "secBS", "secA", "secA"]);
    expect(out[2].subjects.length).toBe(7);
    expect(out[0].subjects.length).toBe(12);
    await settleBackground(cacheMode);
    expect(new Set(cacheMode.sets).size).toBe(4); // one entry per college and section, written once each
    expect(cacheMode.sets.length).toBe(4);
  });

  it("an id that contains the key separator is never cached (the key could read as another pair)", async () => {
    cacheMode.mode = "json";
    const { loadSectionCore } = await loader();
    await loadSectionCore(db(), "c1", { ...sectionA, id: "sec|A" } as unknown as Section & { id: string });
    await loadSectionCore(db(), "c|1", sectionA);
    expect(cacheMode.gets).toEqual([]);
    expect(cacheMode.background).toEqual([]);
  });

  it("reads once: a second call, another student's call and 50 concurrent calls cost nothing more", async () => {
    const { loadSectionCore } = await loader();
    const before = fake.readCount;
    await loadSectionCore(db(), "c1", sectionA);
    const cold = fake.readCount - before;
    expect(cold).toBe(COLD);
    await loadSectionCore(db(), "c1", sectionA);
    await Promise.all(Array.from({ length: 50 }, () => loadSectionCore(db(), "c1", sectionA)));
    expect(fake.readCount - before).toBe(cold);
  });

  it("concurrent first callers share one load, even when the shared cache is slow", async () => {
    cacheMode.mode = "json";
    const { loadSectionCore } = await loader();
    const before = fake.readCount;
    await Promise.all(Array.from({ length: 20 }, () => loadSectionCore(db(), "c1", sectionA)));
    expect(fake.readCount - before).toBe(COLD);
  });

  it("a different section of the same course reads its own slots and lab settings only", async () => {
    const { loadSectionCore } = await loader();
    await loadSectionCore(db(), "c1", sectionA);
    const before = fake.readCount;
    await loadSectionCore(db(), "c1", sectionB);
    expect(fake.readCount - before).toBe(1 + 1 + 1 + 2 + 42 + 12 + 1); // + course, timing, settings and the course's 12 subjects again (not shared between sections)
  });

  it("with a shared cache, another instance sees a change only after the entry expires (60 s) and its own memo (10 s)", async () => {
    cacheMode.mode = "json";
    const one = await loader();
    await one.loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    await db().collection("colleges").doc("c1").collection("timetableSlots").doc("secA_WED_1").update({ subjectName: "Changed" });
    await slotsChanged();
    const name = async () => (await (await loader()).loadSectionCore(db(), "c1", sectionA)).slots.find((s) => s.id === "secA_WED_1")?.subjectName;
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 59_000));
    expect(await name()).toBe("Subject m1");
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 61_000));
    expect(await name()).toBe("Changed");
  });

  it("without a shared cache an instance keeps what it read for 10 seconds only", async () => {
    const { loadSectionCore } = await loader();
    await loadSectionCore(db(), "c1", sectionA);
    await db().collection("colleges").doc("c1").collection("timetableSlots").doc("secA_WED_1").update({ subjectName: "Changed" });
    await slotsChanged();
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 9_000));
    expect((await loadSectionCore(db(), "c1", sectionA)).slots.find((s) => s.id === "secA_WED_1")?.subjectName).toBe("Subject m1");
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 11_000));
    expect((await loadSectionCore(db(), "c1", sectionA)).slots.find((s) => s.id === "secA_WED_1")?.subjectName).toBe("Changed");
  });

  it("each call gets its own copy: changing one never shows in the next", async () => {
    const { loadSectionCore } = await loader();
    const one = await loadSectionCore(db(), "c1", sectionA);
    one.slots[0].subjectName = "scribble";
    one.timing!.numberOfPeriods = 99;
    one.subjects.length = 0;
    const two = await loadSectionCore(db(), "c1", sectionA);
    expect(two.slots[0].subjectName).not.toBe("scribble");
    expect(two.timing!.numberOfPeriods).toBe(7);
    expect(two.subjects.length).toBe(12);
  });

  it("a cache that fails, throws, hangs or returns unusable data falls back to Firestore with the same result", async () => {
    const live = await (async () => { const { loadSectionCore } = await loader(); return loadSectionCore(db(), "c1", sectionA); })();
    for (const mode of ["fail", "garbage", "throws", "hang"] as const) {
      cacheMode.mode = mode;
      const { loadSectionCore } = await loader();
      const before = fake.readCount;
      expect(await loadSectionCore(db(), "c1", sectionA)).toEqual(live);
      expect(fake.readCount - before).toBe(COLD - 44); // read from Firestore (the stored week, not the 44 slots), not from the cache
      await settleBackground(cacheMode, 20);
    }
  });

  it("an entry that no longer matches the section's course or year is not used", async () => {
    cacheMode.mode = "json";
    const one = await loader();
    await one.loadSectionCore(db(), "c1", sectionA); // stored for course cCSE, year 2
    await settleBackground(cacheMode);
    const moved = { ...sectionA, courseId: "cBSE", year: 1 } as unknown as Section & { id: string };
    const core = await (await loader()).loadSectionCore(db(), "c1", moved);
    expect(core.course?.id).toBe("cBSE");
    expect(core.year).toBe(1);
  });

  it("a failing Firestore read is an error, not an empty section, and is not remembered", async () => {
    const { loadSectionCore } = await loader();
    const broken = { ...db(), collection: () => { throw new Error("firestore down"); } } as unknown as FirebaseFirestore.Firestore;
    await expect(loadSectionCore(broken, "c1", sectionA)).rejects.toThrow("firestore down");
    expect((await loadSectionCore(db(), "c1", sectionA)).slots.length).toBe(44); // the next call reads again
  });

  it("every element of a stored entry is checked: a corrupted slot, subject or lab setting means a live read, never an error", async () => {
    cacheMode.mode = "json";
    const one = await loader();
    const live = await one.loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    const good = JSON.parse(cacheMode.store.get("sectionCore|c1|secA")!.json);
    const corrupt: Record<string, unknown>[] = [
      { slots: [null] }, { slots: [{ id: "x" }] }, { slots: [{ ...good.slots[0], periodNumber: "1" }] }, { slots: [good.slots[0], 3] }, { slots: {} },
      { subjects: [null] }, { subjects: [{}] }, { subjects: [{ id: 5 }] }, { subjects: [{ id: "x", code: 3 }] },
      { labSettings: [null] }, { labSettings: [{}] }, { labSettings: [{ id: "a", batchWise: "yes" }] }, { labSettings: [{ id: "a", batchByFaculty: { f: 1 } }] },
      { labSettings: [{ id: "a", batchByPeriodFaculty: { WED_1: { f: 1 } } }] },
      { course: {} }, { timing: { numberOfPeriods: "7" } }, { academicYear: 5 }, { v: 2 },
    ];
    for (const patch of corrupt) {
      cacheMode.store.set("sectionCore|c1|secA", { exp: Date.now() + 60_000, json: JSON.stringify({ ...good, ...patch }) });
      const m = await loader();
      const before = fake.readCount;
      expect(await m.loadSectionCore(db(), "c1", sectionA), JSON.stringify(patch)).toEqual(live);
      expect(fake.readCount - before).toBe(COLD - 44);
      expect(await m.peekSectionCore("c1", sectionA)).not.toBeNull(); // and what it read replaced the bad entry in its memory
      await settleBackground(cacheMode);
      expect(JSON.parse(cacheMode.store.get("sectionCore|c1|secA")!.json).slots[0]).toBeTruthy();
      cacheMode.store.delete("sectionCore|c1|secA");
    }
  });

  it("stores in the background only: not above 1.5 MB, not where after() is unavailable, and the answer is the same either way", async () => {
    cacheMode.mode = "json";
    const { loadSectionCore } = await loader();
    const live = await loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual(["sectionCore|c1|secA"]);
    // too big: a slot with a 1.6 MB classroom text
    cacheMode.store.clear(); cacheMode.sets = [];
    await db().collection("colleges").doc("c1").collection("timetableSlots").doc("secA_WED_1").update({ classroom: "x".repeat(1_600_000) });
    await slotsChanged();
    const big = await (await loader()).loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    expect(big.slots.find((s) => s.id === "secA_WED_1")?.classroom?.length).toBe(1_600_000); // still served, live
    expect(cacheMode.sets).toEqual([]);
    expect(big.slots.length).toBe(live.slots.length);
    // after() unavailable: nothing is written
    removeContext();
    await db().collection("colleges").doc("c1").collection("timetableSlots").doc("secA_WED_1").update({ classroom: "R1" });
    await slotsChanged();
    const plain = await (await loader()).loadSectionCore(db(), "c1", sectionA);
    removeContext = startRequestScope(cacheMode);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([]);
    expect(plain.slots.length).toBe(44);
  });

  it("a payload that is too big is not measured or tried again by the same instance for a minute", async () => {
    cacheMode.mode = "json";
    await db().collection("colleges").doc("c1").collection("timetableSlots").doc("secA_WED_1").update({ classroom: "x".repeat(1_600_000) });
    await slotsChanged();
    const m = await loader();
    await m.loadSectionCore(db(), "c1", sectionA);
    vi.setSystemTime(new Date(WEDNESDAY.getTime() + 11_000)); // past the 10 s memo: it is read again, and not offered to the cache again
    await m.loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    expect(cacheMode.sets).toEqual([]);
    expect(cacheMode.background).toEqual([]);
  });
});

describe("lab settings: the document-id prefix covers current and legacy documents", () => {
  beforeEach(() => {
    vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); seedStudentWorld(fake, { labSettings: "split", courseSubjects: 12 });
    cacheMode.mode = "real"; cacheMode.store.clear(); cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = [];
  });
  const ids = async () => (await (await loader()).loadSectionCore(db(), "c1", sectionA)).labSettings.map((l) => l.id).sort();
  const put = (id: string, data: Record<string, unknown>) => fake.seed(`colleges/c1/sectionLabBatchSettings/${id}`, data);

  it("a legacy document with no sectionId (and no subjectId) is found; one with the right sectionId too", async () => {
    put("secA_m1", { batchWise: true, batchByFaculty: { fac0: "Batch 1" } }); // legacy: only the id says which section and lab
    put("secA_m2", { sectionId: "secA", subjectId: "m2", batchWise: false, batchByFaculty: {} });
    expect(await ids()).toEqual(["secA_l1", "secA_l2", "secA_m1", "secA_m2"]);
  });

  it("another section's documents are not taken: a lookalike prefix, another sectionId, an empty subject", async () => {
    put("secAB_l1", { sectionId: "secAB", subjectId: "l1", batchWise: true, batchByFaculty: {} }); // "secA" + "B", not "secA_"
    put("secA_x", { sectionId: "somethingElse", subjectId: "x", batchWise: true, batchByFaculty: {} }); // the id says secA, the field says otherwise
    put("secA_", { batchWise: true, batchByFaculty: {} }); // no subject
    put("secB_l9", { sectionId: "secB", subjectId: "l9", batchWise: true, batchByFaculty: {} });
    expect(await ids()).toEqual(["secA_l1", "secA_l2"]);
  });

  it("the modes, and so the batch every period shows, equal what the old per-subject lookup gave - legacy documents included", async () => {
    put("secA_m1", { batchWise: true, batchByFaculty: { fac0: "Batch 1" } });
    put("secA_m3", { batchWise: false });
    put("secA_m4", { sectionId: "secA", subjectId: "m4", batchWise: true, batchByFaculty: {}, batchByPeriodFaculty: { WED_4: { fac3: "Batch 2" } } });
    const { loadSectionCore, labModesOf } = await loader();
    const core = await loadSectionCore(db(), "c1", sectionA);
    const fromCore = labModesOf(core);
    const fromOld = await loadLabBatchModes(db(), "c1", ["l1", "l2", "m1", "m2", "m3", "m4"].map((subjectId) => ({ sectionId: "secA", subjectId })));
    expect(fromCore).toEqual(fromOld);
    for (const sl of core.slots) {
      expect(effectiveLabBatch(sl.labBatch, fromCore, "secA", sl.subjectId, sl.facultyId, sl.batchPinned, sl))
        .toBe(effectiveLabBatch(sl.labBatch, fromOld, "secA", sl.subjectId, sl.facultyId, sl.batchPinned, sl));
    }
  });

  it("reads the same number of documents as the field query did (only the existing ones)", async () => {
    const { loadSectionCore } = await loader();
    const before = fake.readCount;
    await loadSectionCore(db(), "c1", sectionA);
    expect(fake.readCount - before).toBe(1 + 1 + 1 + 2 + 44 + 12 + 2);
  });
});

describe("peekSectionCore", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); seedStudentWorld(fake, { courseSubjects: 12, labSettings: "split" }); cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; });

  it("is null when nothing is stored, and a peek reads no Firestore and stores nothing", async () => {
    const m = await loader();
    const before = fake.readCount;
    expect(await m.peekSectionCore("c1", sectionA)).toBeNull();
    expect(fake.readCount).toBe(before);
    expect(cacheMode.sets).toEqual([]);
  });

  it("returns what loadSectionCore stored, equal to it, with revived Timestamps and its own copy", async () => {
    const one = await loader();
    const loaded = await one.loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    const m = await loader();
    const peeked = (await m.peekSectionCore("c1", sectionA))!;
    expect(peeked).toEqual(loaded);
    expect(peeked.timing!.semesters![0].startDate).toBeInstanceOf(Timestamp);
    peeked.slots.length = 0;
    expect((await m.peekSectionCore("c1", sectionA))!.slots.length).toBe(loaded.slots.length);
  });

  it("is null for another course or year, an older shape, garbage, a failing or hanging cache and ids with the separator", async () => {
    const one = await loader();
    await one.loadSectionCore(db(), "c1", sectionA);
    await settleBackground(cacheMode);
    expect(await (await loader()).peekSectionCore("c1", { ...sectionA, courseId: "cBSE" })).toBeNull();
    expect(await (await loader()).peekSectionCore("c1", { ...sectionA, year: 1 })).toBeNull();
    const raw = cacheMode.store.get("sectionCore|c1|secA")!;
    cacheMode.store.set("sectionCore|c1|secA", { ...raw, json: JSON.stringify({ ...JSON.parse(raw.json), v: 0 }) });
    expect(await (await loader()).peekSectionCore("c1", sectionA)).toBeNull();
    for (const mode of ["fail", "garbage", "throws", "hang"] as const) {
      cacheMode.mode = mode;
      expect(await (await loader()).peekSectionCore("c1", sectionA)).toBeNull();
    }
    expect(await (await loader()).peekSectionCore("c|1", sectionA)).toBeNull();
  });
});

describe("labModesOf", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); cacheMode.mode = "real"; cacheMode.store.clear(); cacheMode.hangPrefixes = []; });

  it("reads the settings exactly as loadLabBatchModes does, for every kind of document (including legacy ones)", async () => {
    seedStudentWorld(fake, { labSettings: "split" });
    fake.seed("colleges/c1/sectionLabBatchSettings/secA_m1", { sectionId: "secA", subjectId: "m1" }); // no batchWise: still batch-wise by default
    fake.seed("colleges/c1/sectionLabBatchSettings/secA_m2", { sectionId: "secA", subjectId: "m2", batchWise: false });
    fake.seed("colleges/c1/sectionLabBatchSettings/secA_m3", { sectionId: "secA", subjectId: "m3", batchWise: true, batchByPeriodFaculty: { WED_3: { fac2: "Batch 2" } } });
    const { loadSectionCore, labModesOf } = await loader();
    const core = await loadSectionCore(db(), "c1", sectionA);
    const fromCore = labModesOf(core);
    const fromOld = await loadLabBatchModes(db(), "c1", ["l1", "l2", "m1", "m2", "m3", "m4"].map((subjectId) => ({ sectionId: "secA", subjectId })));
    expect(fromCore).toEqual(fromOld);
    // and they give the same batch for every period of the section
    for (const s of core.slots) {
      expect(effectiveLabBatch(s.labBatch, fromCore, "secA", s.subjectId, s.facultyId, s.batchPinned, s))
        .toBe(effectiveLabBatch(s.labBatch, fromOld, "secA", s.subjectId, s.facultyId, s.batchPinned, s));
    }
  });
});
