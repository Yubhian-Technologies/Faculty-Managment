import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory stand-in for the Vercel Runtime Cache (ttl, tags, expiry), as in catalogSubjects.test.ts.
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

import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import { loadTimetableBasics, loadTimetableContext } from "./loadContext";
import { expireCatalogSubjects } from "./catalogSubjects";
import { readFileSync } from "node:fs";

const C = "colleges/c1";
const timing = (courseId: string, year: number) => ({
  courseId, year, collegeStartTime: "09:00", collegeEndTime: "16:00", numberOfPeriods: 3, periodDurationMinutes: 50,
  lunchBreak: { afterPeriod: 0, durationMinutes: 0 }, shortBreaks: [],
  periods: [1, 2, 3].map((p) => ({ period: p, startTime: `0${8 + p}:00`, endTime: `0${8 + p}:50` })),
});

function seed(fake: FakeFirestore, subjects = 8) {
  store.clear();
  fake.seed(`${C}/courseYearTimings/co1_year1`, timing("co1", 1));
  fake.seed(`${C}/sections/s1`, { name: "A", department: "CSE", courseId: "co1", year: 1 });
  for (let i = 0; i < subjects; i++) fake.seed(`${C}/subjects/sub${i}`, { courseId: "co1", year: 1, name: `Subject ${i}`, type: i === 0 ? "PRACTICAL" : "THEORY" });
  fake.seed(`${C}/subjects/other`, { courseId: "co2", year: 1, name: "Elsewhere", type: "THEORY" });
  fake.seed(`${C}/teachingAssignments/a1`, { sectionId: "s1", facultyId: "f1", subjectId: "sub0", facultyName: "F One" });
  for (let i = 0; i < 20; i++) fake.seed(`${C}/timetableSlots/x${i}`, { sectionId: "s2", facultyId: "f1", courseId: "co1", year: 2, day: "MON", periodNumber: (i % 3) + 1, source: "GENERATED" });
  fake.seed(`${C}/timetableDrafts/s2`, { sectionId: "s2", courseId: "co1", year: 2, semester: null, status: "DRAFT", slots: [] });
}

describe("loadTimetableBasics (remove / merge / unmerge)", () => {
  let fake: FakeFirestore;
  beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); seed(fake); });

  it("gives the same section, timing and semester as the full context", async () => {
    const full = (await loadTimetableContext(asFirestore(fake), "c1", "s1"))!;
    const basics = (await loadTimetableBasics(asFirestore(fake), "c1", "s1"))!;
    expect(basics).toEqual({ section: full.section, timing: full.timing, currentSemester: full.currentSemester });
    expect(basics.timing).not.toBeNull();
  });

  it("honours the requested semester and an unknown section", async () => {
    const full = (await loadTimetableContext(asFirestore(fake), "c1", "s1", 2))!;
    expect((await loadTimetableBasics(asFirestore(fake), "c1", "s1", 2))!.currentSemester).toBe(full.currentSemester);
    expect(await loadTimetableBasics(asFirestore(fake), "c1", "nope")).toBeNull();
  });

  it("falls back to the course that owns a shared year, like the full context", async () => {
    fake.seed(`${C}/sections/s9`, { name: "Z", department: "CSE", courseId: "branch", year: 1 });
    const full = (await loadTimetableContext(asFirestore(fake), "c1", "s9"))!;
    const basics = (await loadTimetableBasics(asFirestore(fake), "c1", "s9"))!;
    expect(basics.timing).toEqual(full.timing);
  });

  it("reads only the section and the timings", async () => {
    const before = fake.readCount;
    await loadTimetableBasics(asFirestore(fake), "c1", "s1");
    const basicsReads = fake.readCount - before;
    const b2 = fake.readCount;
    await loadTimetableContext(asFirestore(fake), "c1", "s1");
    const fullReads = fake.readCount - b2;
    expect(basicsReads).toBe(2); // the section + one timing
    expect(fullReads).toBeGreaterThan(20);
  });
});

describe("the context's subjects are kept for 5 minutes", () => {
  it("a second context call does not read the course's subjects again, and answers the same", async () => {
    const fake = new FakeFirestore({ latencyMs: 0 });
    seed(fake, 40);
    const a = fake.readCount;
    const first = (await loadTimetableContext(asFirestore(fake), "c1", "s1"))!;
    const firstReads = fake.readCount - a;
    const b = fake.readCount;
    const second = (await loadTimetableContext(asFirestore(fake), "c1", "s1"))!;
    const secondReads = fake.readCount - b;
    expect(firstReads - secondReads).toBe(40);
    expect(second.courseYearSubjects.map((s) => s.id)).toEqual(first.courseYearSubjects.map((s) => s.id));
    expect(second.subjectsById.get("sub0")?.type).toBe("PRACTICAL");
    expect(second.subjectsById.has("other")).toBe(false);
  });

  it("a subject change shows once its writer expires the copy", async () => {
    const fake = new FakeFirestore({ latencyMs: 0 });
    seed(fake);
    expect((await loadTimetableContext(asFirestore(fake), "c1", "s1"))!.subjectsById.get("sub0")?.type).toBe("PRACTICAL");
    fake.seed(`${C}/subjects/sub0`, { courseId: "co1", year: 1, name: "Subject 0", type: "THEORY" });
    expect((await loadTimetableContext(asFirestore(fake), "c1", "s1"))!.subjectsById.get("sub0")?.type).toBe("PRACTICAL"); // within the 5 minutes
    expireCatalogSubjects("c1");
    expect((await loadTimetableContext(asFirestore(fake), "c1", "s1"))!.subjectsById.get("sub0")?.type).toBe("THEORY");
  });
});

describe("the draft route", () => {
  const src = readFileSync(new URL("../../app/api/college/timetable/draft/route.ts", import.meta.url), "utf8");
  const patch = src.slice(src.indexOf("export async function PATCH"));
  it("loads only the basics for remove, merge and unmerge, and the full context for every placing action", () => {
    expect(patch).toMatch(/placesNothing = action === "remove" \|\| action === "merge" \|\| action === "unmerge"/);
    expect(patch).toMatch(/placesNothing\s*\?\s*await loadTimetableBasics\([^)]*\)\s*:\s*await loadTimetableContext\(/);
  });
  it("the three actions that skip the context never read it", () => {
    const merge = patch.slice(patch.indexOf('if (action === "merge" || action === "unmerge")'), patch.indexOf('if (action === "assign")'));
    expect(merge).not.toContain("ctx");
    const removeStart = patch.indexOf('if (action === "remove") {');
    const remove = patch.slice(removeStart, patch.indexOf('} else if (action === "add")', removeStart));
    expect(remove).not.toContain("ctx");
    expect(patch).toContain('action !== "remove"'); // the heads-up after a placement is skipped for a removal
  });
});
