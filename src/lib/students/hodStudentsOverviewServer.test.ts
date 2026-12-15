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

const bfBySection = new Map<string, Map<string, { held: number; attended: number; from: string; to: string }[]>>();
vi.mock("@/lib/studentAttendance/broughtForward", async () => {
  const actual = await vi.importActual<typeof import("@/lib/studentAttendance/broughtForward")>("@/lib/studentAttendance/broughtForward");
  return { ...actual, loadSectionBroughtForward: async (_db: unknown, _c: string, sectionId: string) => bfBySection.get(sectionId) ?? new Map() };
});

import { bfTotal, loadSectionBroughtForward } from "@/lib/studentAttendance/broughtForward";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { istDateKey } from "@/lib/attendance/istTime";
import { toDate } from "@/lib/utils";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, writableSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { loadAcademicYearConfig, sessionInAcademicYear, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { indexSessions, isOnDutyMark, tallyStudent } from "@/lib/studentAttendance/counting";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { expireAttendanceHistory } from "@/lib/studentAttendance/overviewHistory";
import type { StudentAttendanceSession } from "@/types";
import { overviewAttendance, type OverviewAttendance, type OverviewSectionRef, type OverviewStudentRef } from "./hodStudentsOverviewServer";

type Db = FirebaseFirestore.Firestore;

// REFERENCE: the overview calculation exactly as it was before the history cache (one query per section, everything up
// to today, one pass). The new overviewAttendance must return the same thing for every student and section.
async function legacyOverviewAttendance(db: Db, collegeId: string, sections: OverviewSectionRef[], students: OverviewStudentRef[], short = 75): Promise<OverviewAttendance> {
  const college = db.collection("colleges").doc(collegeId);
  const today = nowInIndia().dateISO;
  const cfg = await loadAcademicYearConfig(db, collegeId);
  const window = windowForAcademicYear(cfg.currentLabel, cfg);
  const timing = new Map<string, ReturnType<typeof loadEffectiveTiming>>();
  const timingOf = (courseId: string, year: number) => {
    const k = `${courseId}_${year}`;
    if (!timing.has(k)) timing.set(k, loadEffectiveTiming(db, collegeId, courseId, year).catch(() => null));
    return timing.get(k)!;
  };
  const bySection = new Map<string, OverviewStudentRef[]>();
  for (const s of students) if (s.sectionId) bySection.set(s.sectionId, [...(bySection.get(s.sectionId) ?? []), s]);

  const out: OverviewAttendance = { pct: {}, today: {}, section: {} };
  const todaySessions: StudentAttendanceSession[] = [];
  await Promise.all(sections.filter((s) => bySection.has(s.id)).map(async (sec) => {
    const t = await timingOf(sec.courseId, sec.year);
    const current = resolveCurrentSemester(t, new Date());
    const startRaw = t?.semesters?.find((x) => x.semester === current)?.startDate;
    const start = startRaw ? toDate(startRaw) : null;
    const from = start ? istDateKey(start) : window?.from;
    let q: FirebaseFirestore.Query = college.collection("studentAttendance").where("sectionId", "==", sec.id).where("status", "==", "SUBMITTED");
    if (from) q = q.where("date", ">=", from);
    q = q.where("date", "<=", today);
    // Every semester ended, no next one set: nothing is counted (the reset state), not the whole academic year.
    const list = (current === SEMESTERS_ENDED ? [] : (await q.get()).docs).map((d) => d.data() as StudentAttendanceSession)
      .filter((r) => matchesCurrentSemester(r.semester, current) && sessionInAcademicYear(r, window ?? null));
    todaySessions.push(...list.filter((r) => r.date === today));
    const indexed = indexSessions(list);
    let held = 0, attended = 0, below = 0, below65 = 0;
    // Brought-forward totals (broughtForward.ts) when this semester's window covers their whole period.
    const bf = await loadSectionBroughtForward(college.firestore, college.id, sec.id);
    for (const stu of bySection.get(sec.id) ?? []) {
      const own = tallyStudent(indexed, stu.id, effectiveJoiningDate(stu));
      const b = bfTotal(bf.get(stu.id) ?? [], { from: from ?? null, to: today });
      const tally = { held: own.held + b.held, attended: own.attended + b.attended };
      const p = calcPercent(tally.attended, tally.held);
      if (p == null) continue;
      out.pct[stu.id] = p;
      held += tally.held; attended += tally.attended;
      if (p < short) below += 1;
      if (p < 65) below65 += 1;
    }
    out.section[sec.id] = { pct: calcPercent(attended, held), below, below65, todayPct: null, semester: writableSemester(current) };
  }));

  // Today: P if present in any period, OD if only on duty, A if absent in every period marked so far.
  const todayCounts = new Map<string, { marked: number; present: number }>();
  for (const s of todaySessions) {
    const c = todayCounts.get(s.sectionId ?? "") ?? { marked: 0, present: 0 };
    for (const e of s.entries ?? []) {
      const cur = out.today[e.studentId];
      if (e.status === "PRESENT") out.today[e.studentId] = "P";
      else if (isOnDutyMark(e.status)) { if (cur !== "P") out.today[e.studentId] = "OD"; }
      else if (!cur) out.today[e.studentId] = "A";
      if (isOnDutyMark(e.status)) continue;
      c.marked += 1;
      if (e.status === "PRESENT") c.present += 1;
    }
    todayCounts.set(s.sectionId ?? "", c);
  }
  for (const [id, c] of todayCounts) if (out.section[id]) out.section[id].todayPct = calcPercent(c.present, c.marked);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

const C = "c1";
const TODAY = "2026-12-15";
let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as Db;

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-15T05:00:00Z")); }); // 10:30 IST
afterAll(() => { vi.useRealTimers(); });

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const days = (() => { const out: string[] = []; for (let d = new Date("2026-04-01T00:00:00Z"); d <= new Date(`${TODAY}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) out.push(d.toISOString().slice(0, 10)); return out; })();

interface World { sections: OverviewSectionRef[]; students: OverviewStudentRef[] }

async function seed(seedNo: number): Promise<World> {
  fake = new FakeFirestore({ latencyMs: 0 });
  store.clear();
  bfBySection.clear();
  const r = rng(seedNo);
  const col = (name: string) => db().collection("colleges").doc(C).collection(name);
  // One course with a running semester 1, one whose only semester ended in May (nothing is counted for it).
  await col("courseYearTimings").doc("crs1_year1").set({ semesters: [{ semester: 1, startDate: new Date("2026-08-24T00:00:00Z"), endDate: new Date("2026-12-31T00:00:00Z") }] });
  await col("courseYearTimings").doc("crs2_year1").set({ semesters: [{ semester: 1, startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-05-31T00:00:00Z") }] });
  await col("courseYearTimings").doc("crs3_year1").set({ semesters: [{ semester: 1, startDate: new Date("2027-01-05T00:00:00Z"), endDate: new Date("2027-05-30T00:00:00Z") }] });
  const sections: OverviewSectionRef[] = [
    { id: "secA", courseId: "crs1", year: 1 }, { id: "secB", courseId: "crs1", year: 1 },
    { id: "secEnded", courseId: "crs2", year: 1 }, { id: "secEmpty", courseId: "crs1", year: 1 },
    { id: "secUp", courseId: "crs3", year: 1 }, // its semester starts next month: nothing counts yet, not even today's sessions
  ];
  const students: OverviewStudentRef[] = [];
  for (const sec of sections) {
    const n = sec.id === "secEmpty" ? 0 : 4 + Math.floor(r() * 8);
    for (let i = 0; i < n; i++) {
      // Late joiners, malformed joining dates and a student with no sessions at all are all in the mix.
      const doj = r() < 0.3 ? days[Math.floor(r() * days.length)] : r() < 0.1 ? "not-a-date" : null;
      students.push({ id: `${sec.id}_${i}`, sectionId: sec.id, dateOfJoining: doj });
    }
  }
  students.push({ id: "unplaced", sectionId: null });
  const marks = ["PRESENT", "ABSENT", "ON_DUTY", null];
  const total = 60 + Math.floor(r() * 140);
  for (let i = 0; i < total; i++) {
    const sec = sections[Math.floor(r() * 3)]; // secEmpty has no students
    const roster = students.filter((s) => s.sectionId === sec.id);
    const date = r() < 0.2 ? TODAY : days[Math.floor(r() * days.length)];
    await col("studentAttendance").doc(`ses${i}`).set({
      sectionId: sec.id, subjectId: `sub${Math.floor(r() * 4)}`, date, periodNumber: 1 + Math.floor(r() * 8),
      status: r() < 0.85 ? "SUBMITTED" : "DRAFT", // a draft never counts
      ...(r() < 0.6 ? { semester: r() < 0.9 ? 1 : 2 } : {}), // another semester's session never counts
      ...(r() < 0.3 ? { academicYear: r() < 0.9 ? "2026-27" : "2025-26" } : {}),
      entries: roster.filter(() => r() < 0.9).map((s) => ({ studentId: s.id, status: marks[Math.floor(r() * marks.length)] })),
    });
  }
  for (const [i, date] of [TODAY, "2026-12-10", "2026-12-01"].entries()) {
    await col("studentAttendance").doc(`up${i}`).set({
      sectionId: "secUp", subjectId: "subU", date, periodNumber: 1, status: "SUBMITTED", semester: 1,
      entries: students.filter((s) => s.sectionId === "secUp").map((s) => ({ studentId: s.id, status: "PRESENT" })),
    });
  }
  // Brought-forward totals: counted for one student, a record outside the semester window for another.
  const bf = new Map<string, { held: number; attended: number; from: string; to: string }[]>();
  bf.set("secA_0", [{ held: 40, attended: 31, from: "2026-08-31", to: "2026-11-18" }]);
  bf.set("secA_1", [{ held: 9, attended: 9, from: "2026-08-01", to: "2026-08-20" }]);
  bfBySection.set("secA", bf);
  return { sections, students };
}

const sameOutput = (a: OverviewAttendance, b: OverviewAttendance) => expect(b).toEqual(a);

describe("overviewAttendance: history cache returns exactly what the single pass returned", () => {
  beforeEach(() => { store.clear(); });

  it("matches for every student and section across randomised worlds (percentages, today's mark, section figures)", async () => {
    for (let seedNo = 1; seedNo <= 12; seedNo++) {
      const w = await seed(seedNo);
      const expected = await legacyOverviewAttendance(db(), C, w.sections, w.students);
      const first = await overviewAttendance(db(), C, w.sections, w.students);   // history loaded and stored
      sameOutput(expected, first);
      const second = await overviewAttendance(db(), C, w.sections, w.students);  // history served from the cache
      sameOutput(expected, second);
      expect(Object.keys(expected.pct).length, `seed ${seedNo}: the world must contain counted students`).toBeGreaterThan(0);
    }
  });

  it("matches with the 75 % shortage line moved", async () => {
    const w = await seed(99);
    sameOutput(await legacyOverviewAttendance(db(), C, w.sections, w.students, 90), await overviewAttendance(db(), C, w.sections, w.students, 90));
  });

  it("a semester that has not started counts nothing, not even sessions dated today", async () => {
    const w = await seed(4);
    const out = await overviewAttendance(db(), C, w.sections, w.students);
    for (const s of w.students.filter((x) => x.sectionId === "secUp")) { expect(out.pct[s.id]).toBeUndefined(); expect(out.today[s.id]).toBeUndefined(); }
    sameOutput(await legacyOverviewAttendance(db(), C, w.sections, w.students), out);
  });

  it("leaves a section with no students out, and a semester that ended counts nothing (as before)", async () => {
    const w = await seed(3);
    const out = await overviewAttendance(db(), C, w.sections, w.students);
    expect(out.section["secEmpty"]).toBeUndefined();
    expect(out.section["secEnded"].pct).toBeNull();
    expect(out.section["secEnded"].semester).toBeNull();
  });
});

describe("overviewAttendance: reads and freshness", () => {
  const sessionReads = async (fn: () => Promise<unknown>) => { const before = fake.readCount; await fn(); return fake.readCount - before; };

  it("a second call reads only today's sessions, not the semester's history", async () => {
    const w = await seed(5);
    const firstReads = await sessionReads(() => overviewAttendance(db(), C, w.sections, w.students));
    const secondReads = await sessionReads(() => overviewAttendance(db(), C, w.sections, w.students));
    const legacyReads = await sessionReads(() => legacyOverviewAttendance(db(), C, w.sections, w.students));
    expect(secondReads).toBeLessThan(firstReads);
    expect(secondReads).toBeLessThan(legacyReads);
    console.log(`reads per overview in the fake Firestore: before the change ${legacyReads}, new first call ${firstReads}, new repeat call ${secondReads}`);
  });

  it("today's marks are fresh on every call even while the history is cached", async () => {
    const w = await seed(6);
    // Start the day with nothing marked, so the session added below is the only thing that can set today's mark.
    for (const d of (await db().collection("colleges").doc(C).collection("studentAttendance").where("date", "==", TODAY).get()).docs) await d.ref.delete();
    const before = await overviewAttendance(db(), C, w.sections, w.students);
    // A student with no mark today yet, so the new session is the only thing that can set "A".
    const stu = w.students.find((s) => s.sectionId === "secA" && before.today[s.id] === undefined)!;
    expect(stu).toBeDefined();
    await db().collection("colleges").doc(C).collection("studentAttendance").doc("todayNew").set({
      sectionId: "secA", subjectId: "subX", date: TODAY, periodNumber: 3, status: "SUBMITTED", semester: 1,
      entries: [{ studentId: stu.id, status: "ABSENT" }],
    });
    const after = await overviewAttendance(db(), C, w.sections, w.students);
    expect(after.today[stu.id]).toBe("A");
    expect(after).toEqual(await legacyOverviewAttendance(db(), C, w.sections, w.students));
    expect(after.pct[stu.id]).not.toBe(before.pct[stu.id]);
  });

  it("a correction to an earlier day shows after the writer expires the history, and not before (TTL otherwise)", async () => {
    const w = await seed(7);
    const stu = w.students.find((s) => s.sectionId === "secB")!;
    const ses = db().collection("colleges").doc(C).collection("studentAttendance").doc("past1");
    await ses.set({ sectionId: "secB", subjectId: "subY", date: "2026-11-02", periodNumber: 2, status: "SUBMITTED", semester: 1, entries: [{ studentId: stu.id, status: "PRESENT" }] });
    const warm = await overviewAttendance(db(), C, w.sections, w.students); // history cached with "past1" present
    await ses.update({ entries: [{ studentId: stu.id, status: "ABSENT" }] }); // an office correction
    // Not yet expired: the cached history still holds the old mark (bounded by the 10 minute TTL).
    expect((await overviewAttendance(db(), C, w.sections, w.students)).pct[stu.id]).toBe(warm.pct[stu.id]);
    // The correction route calls this after its commit; a past date expires the college's history.
    expireAttendanceHistory(C, ["2026-11-02"]);
    const fresh = await overviewAttendance(db(), C, w.sections, w.students);
    expect(fresh).toEqual(await legacyOverviewAttendance(db(), C, w.sections, w.students));
    expect(fresh.pct[stu.id]).not.toBe(warm.pct[stu.id]);
  });

  it("a change dated today does not expire the history (live marking never empties the cache)", async () => {
    const w = await seed(8);
    await overviewAttendance(db(), C, w.sections, w.students);
    const keys = store.size;
    expireAttendanceHistory(C, [TODAY]);
    expect(store.size).toBe(keys);
  });

  it("the cache entry ends after 10 minutes (the bound for writers that bypass the app)", async () => {
    const w = await seed(9);
    await overviewAttendance(db(), C, w.sections, w.students);
    const reads = await sessionReads(() => overviewAttendance(db(), C, w.sections, w.students));
    vi.setSystemTime(new Date(Date.now() + 11 * 60_000));
    const later = await sessionReads(() => overviewAttendance(db(), C, w.sections, w.students));
    expect(later).toBeGreaterThan(reads);
    vi.setSystemTime(new Date("2026-12-15T05:00:00Z"));
  });
});
