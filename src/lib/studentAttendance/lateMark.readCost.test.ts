import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeDocRef, FakeFirestore, FakeQuery } from "@/test-support/fakeFirestore";
import { settleBackground, startRequestScope } from "@/test-support/fleetCacheMock";

// What one faculty member's Missed Classes list (GET student-attendance/late-mark -> missedPeriods) reads, by
// collection: on a new server instance, on the same instance a little later, and on another instance once the
// fleet-shared caches are warm. Measurement for Plan 3 (caching the list); no app code depends on it.
// Production 18-19/12/2026: late-mark read 968,906 documents - timetableSlots 29%, leaveRequests 15%,
// classAdjustments 11%, holidays 9%, settings 9%, studentAttendance 8%, attendanceRecords 4%.

const cacheMode = vi.hoisted(() => ({ mode: "json" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[], expired: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

const C = "colleges/c1";
// Saturday 19/12/2026, 17:30 IST: Late Marking (3 days) covers 16/12 (Wed) .. 19/12 (Sat).
const NOW = new Date("2026-12-19T12:00:00Z");
const DATES = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
const ts = (iso: string) => Timestamp.fromDate(new Date(`${iso}T00:00:00Z`));

let fake: FakeFirestore;
let removeContext: () => void;
const byCollection = new Map<string, number>();
const tally = (path: string, n: number) => {
  const parts = path.split("/");
  const name = parts.length % 2 === 0 ? parts[parts.length - 2] : parts[parts.length - 1];
  byCollection.set(name, (byCollection.get(name) ?? 0) + n);
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  removeContext = startRequestScope(cacheMode);
  // Count every document read by collection (the fake only keeps a total).
  const snapNow = FakeDocRef.prototype.snapNow;
  FakeDocRef.prototype.snapNow = function (this: FakeDocRef) { tally(this.path, 1); return snapNow.call(this); };
  const evalNow = FakeQuery.prototype.evalNow;
  FakeQuery.prototype.evalNow = function (this: FakeQuery) {
    const rows = evalNow.call(this);
    const spec = (this as unknown as { spec: { collectionPath?: string; group?: string } }).spec;
    tally(spec.collectionPath ?? spec.group ?? "?", rows.length);
    return rows;
  };
});
afterAll(() => { vi.useRealTimers(); removeContext(); });

function seed() {
  fake = new FakeFirestore({ latencyMs: 0 });
  const put = (path: string, data: Record<string, unknown>) => fake.seed(`${C}/${path}`, data);
  put("settings/attendancePosting", { lateMarkDays: 3 });
  put("courseYearTimings/co1_year2", {
    courseId: "co1", year: 2, collegeEndTime: "16:30",
    periods: [1, 2, 3, 4, 5, 6].map((p) => ({ period: p, startTime: `${String(8 + p).padStart(2, "0")}:00`, endTime: `${String(8 + p).padStart(2, "0")}:50` })),
  });
  put("sections/secA", { name: "A", department: "CSE", year: 2, courseId: "co1" });
  put("sections/secB", { name: "B", department: "CSE", year: 2, courseId: "co1" });
  // The faculty member: 4 periods a day, Monday to Saturday (24 slots).
  for (const day of DAYS) for (const p of [1, 2, 4, 5]) {
    put(`timetableSlots/${day}_${p}`, { facultyId: "f1", day, periodNumber: p, assignmentId: p < 3 ? "a1" : "a2", sectionId: p < 3 ? "secA" : "secB", subjectId: p < 3 ? "sub1" : "sub2", subjectName: p < 3 ? "Physics" : "Chemistry", courseId: "co1", year: 2, department: "CSE" });
  }
  // Colleagues' slots in the same sections (they make up the section's day).
  for (const day of DAYS) for (const p of [3, 6]) put(`timetableSlots/o_${day}_${p}`, { facultyId: "f2", day, periodNumber: p, assignmentId: "b1", sectionId: "secA", subjectId: "sub3", subjectName: "Maths", courseId: "co1", year: 2, department: "CSE" });
  // Their own leave history: 20 approved leaves earlier this year.
  for (let i = 0; i < 20; i++) {
    const d = `2026-${String(7 + Math.floor(i / 5)).padStart(2, "0")}-${String(2 + (i % 5) * 5).padStart(2, "0")}`;
    put(`leaveRequests/mine${i}`, { uid: "u1", status: "APPROVED", leaveType: "CL", fromDate: ts(d), toDate: ts(d), periodSubstitutions: [] });
  }
  // ...and one approved leave inside the window: Thursday 17/12 is shown blocked ("on approved leave").
  put("leaveRequests/mineThu", { uid: "u1", status: "APPROVED", leaveType: "CL", fromDate: ts("2026-12-17"), toDate: ts("2026-12-17"), periodSubstitutions: [] });
  // The college's live leaves (other people), which the shared substitution pool reads.
  for (let i = 0; i < 60; i++) put(`leaveRequests/other${i}`, { uid: `x${i}`, status: "APPROVED", leaveType: "CL", fromDate: ts("2026-12-15"), toDate: ts("2026-12-22"), periodSubstitutions: [] });
  // Holidays and breaks of the year, class adjustments of the days, others' sessions.
  for (let i = 0; i < 12; i++) put(`holidays/h${i}`, { date: `2026-${String(1 + i).padStart(2, "0")}-15`, name: `Holiday ${i}` });
  put("summerHolidays/s1", { fromDate: "2027-05-01", toDate: "2027-06-10" });
  put("semBreaks/b1", { fromDate: "2027-01-01", toDate: "2027-01-05" });
  for (const date of DATES) {
    for (let i = 0; i < 5; i++) put(`classAdjustments/${date}_${i}`, { date, status: "ACCEPTED", facultyIds: [`y${i}`, `z${i}`], legs: [] });
    put(`attendanceRecords/u1_${date}`, { uid: "u1", date, checkIn: "08:55" });
    // Period 1 posted, period 2 left as a draft, the rest not opened; a colleague posted their periods.
    put(`studentAttendance/a1_${date}_1`, { assignmentId: "a1", sectionId: "secA", date, periodNumber: 1, status: "SUBMITTED", entries: [] });
    put(`studentAttendance/a1_${date}_2`, { assignmentId: "a1", sectionId: "secA", date, periodNumber: 2, status: "DRAFT", entries: [] });
    for (const p of [3, 6]) put(`studentAttendance/b1_${date}_${p}`, { assignmentId: "b1", sectionId: "secA", subjectId: "sub3", date, periodNumber: p, status: "SUBMITTED", entries: [] });
  }
}

async function instance() {
  vi.resetModules();
  cacheMode.generation++;
  return import("@/lib/studentAttendance/lateMarkServer");
}

type Missed = Awaited<ReturnType<Awaited<ReturnType<typeof instance>>["missedPeriods"]>>;
async function measure(run: () => Promise<Missed>): Promise<{ total: number; by: Record<string, number>; out: Missed }> {
  byCollection.clear();
  const start = fake.readCount;
  const out = await run();
  const by = Object.fromEntries([...byCollection.entries()].sort((a, b) => b[1] - a[1]));
  return { total: fake.readCount - start, by, out };
}

const WHO = { uid: "u1", facultyMemberId: "f1", role: "PANEL_MEMBER" };

beforeEach(() => {
  vi.setSystemTime(NOW);
  seed();
  cacheMode.mode = "json"; cacheMode.store.clear(); cacheMode.keys = []; cacheMode.tags = []; cacheMode.gets = []; cacheMode.sets = []; cacheMode.background = []; cacheMode.hangPrefixes = []; cacheMode.dropSets = []; cacheMode.expired = [];
});

describe("Missed Classes list: reads by collection", () => {
  it("lists the unposted periods of the four days (the draft included)", async () => {
    const { missedPeriods } = await instance();
    const { periods } = await missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    // Newest day first, Sat..Wed: periods 2 (draft), 4, 5 of each day; period 1 was submitted.
    expect(periods.map((p) => `${p.date.slice(8)}-P${p.periodNumber}${p.draft ? "d" : ""}`)).toEqual(
      [...DATES].reverse().flatMap((d) => [`${d.slice(8)}-P2d`, `${d.slice(8)}-P4`, `${d.slice(8)}-P5`]),
    );
    expect(periods.filter((p) => p.blocked).map((p) => p.date)).toEqual(["2026-12-17", "2026-12-17", "2026-12-17"]);
    expect(periods.find((p) => p.date === "2026-12-17")!.blocked).toMatch(/leave/i);
  });

  it("measures a new instance, the same instance again, and another instance with the fleet caches warm", async () => {
    const one = await instance();
    const cold = await measure(() => one.missedPeriods(asFirestore(fake), "c1", WHO, NOW));
    await settleBackground(cacheMode);
    const again = await measure(() => one.missedPeriods(asFirestore(fake), "c1", WHO, NOW));
    const two = await instance();
    const otherInstance = await measure(() => two.missedPeriods(asFirestore(fake), "c1", WHO, NOW));

    // The same list every time.
    expect(again.out).toEqual(cold.out);
    expect(otherInstance.out).toEqual(cold.out);

    // Before the person's approved leaves were read once per list (they were re-read for each of the 4 days): 247 / 133 / 162.
    // Before the days before today were shared (lateMarkPast, 29/12/2026): 184 / 70 / 99 - now only today is worked out again.
    expect({ cold: cold.total, again: again.total, otherInstance: otherInstance.total }).toMatchInlineSnapshot(`
      {
        "again": 36,
        "cold": 192,
        "otherInstance": 44,
      }
    `);
    expect(cold.by).toMatchInlineSnapshot(`
      {
        "attendanceRecords": 4,
        "classAdjustments": 20,
        "classworkSuspendedDays": 0,
        "courseYearTimings": 1,
        "holidays": 0,
        "leaveRequests": 82,
        "midTimetables": 0,
        "permissionRequests": 0,
        "sectionLabBatchSettings": 16,
        "sectionLabFacultyWindows": 8,
        "semBreaks": 0,
        "settings": 9,
        "staffAdjustments": 0,
        "studentAttendance": 28,
        "summerHolidays": 0,
        "timetableSlots": 24,
      }
    `);
    expect(again.by).toMatchInlineSnapshot(`
      {
        "attendanceRecords": 1,
        "courseYearTimings": 1,
        "leaveRequests": 21,
        "permissionRequests": 0,
        "sectionLabBatchSettings": 4,
        "sectionLabFacultyWindows": 2,
        "studentAttendance": 7,
      }
    `);
    expect(otherInstance.by).toMatchInlineSnapshot(`
      {
        "attendanceRecords": 1,
        "classAdjustments": 5,
        "classworkSuspendedDays": 0,
        "courseYearTimings": 1,
        "holidays": 0,
        "leaveRequests": 21,
        "midTimetables": 0,
        "permissionRequests": 0,
        "sectionLabBatchSettings": 4,
        "sectionLabFacultyWindows": 2,
        "semBreaks": 0,
        "settings": 3,
        "studentAttendance": 7,
        "summerHolidays": 0,
        "timetableSlots": 0,
      }
    `);
  });
});

describe("Missed Classes list: the days before today shared by every instance", () => {
  const label = (out: Missed) => out.periods.map((p) => `${p.date.slice(8)}-P${p.periodNumber}${p.draft ? "d" : ""}`);

  it("works out only today on another instance, the same list", async () => {
    const one = await instance();
    const cold = await measure(() => one.missedPeriods(asFirestore(fake), "c1", WHO, NOW));
    expect(cacheMode.sets).toContain(one.lateMarkPastKey("c1", "u1", "2026-12-19", 3));
    await settleBackground(cacheMode);
    const two = await instance();
    const warm = await measure(() => two.missedPeriods(asFirestore(fake), "c1", WHO, NOW));
    expect(warm.out).toEqual(cold.out);
    // Only today's timetable, sessions and check-in are read again.
    expect(warm.by.attendanceRecords).toBe(1);
    expect(warm.total).toBeLessThan(cold.total / 2);
  });

  it("drops the copy when the person posts an earlier day's class; today is always fresh", async () => {
    const one = await instance();
    await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    // Posted elsewhere (another device): today's period shows at once, Friday's waits for the copy to go.
    fake.seed(`${C}/studentAttendance/a2_2026-12-19_4`, { assignmentId: "a2", sectionId: "secB", date: "2026-12-19", periodNumber: 4, status: "SUBMITTED", entries: [] });
    fake.seed(`${C}/studentAttendance/a2_2026-12-18_4`, { assignmentId: "a2", sectionId: "secB", date: "2026-12-18", periodNumber: 4, status: "SUBMITTED", entries: [] });
    const two = await instance();
    const kept = await two.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    expect(label(kept)).not.toContain("19-P4");
    expect(label(kept)).toContain("18-P4");
    // The person's own open / submit of an earlier day drops it for every instance.
    await two.dropLateMarkCache("c1", "u1");
    expect(cacheMode.expired).toContain(two.lateMarkTag("c1", "u1"));
    const fresh = await two.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    expect(label(fresh)).not.toContain("18-P4");
  });

  it("is never used after 10 minutes, for another day, or in another shape", async () => {
    const one = await instance();
    const first = await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    fake.seed(`${C}/studentAttendance/a2_2026-12-18_4`, { assignmentId: "a2", sectionId: "secB", date: "2026-12-18", periodNumber: 4, status: "SUBMITTED", entries: [] });
    const key = one.lateMarkPastKey("c1", "u1", "2026-12-19", 3);
    const stored = JSON.parse(cacheMode.store.get(key)!.json);
    cacheMode.store.set(key, { exp: Date.now() + 3_600_000, json: JSON.stringify({ ...stored, at: Date.now() - one.LATE_MARK_PAST_TTL_MS }) });
    expect(label(await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW))).not.toContain("18-P4");
    cacheMode.store.set(key, { exp: Date.now() + 3_600_000, json: JSON.stringify({ ...stored, v: 0 }) });
    expect(label(await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW))).not.toContain("18-P4");
    cacheMode.store.set(key, { exp: Date.now() + 3_600_000, json: JSON.stringify({ ...stored, dates: ["2026-12-15"] }) });
    expect(label(await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW))).not.toContain("18-P4");
    expect(label(first)).toContain("18-P4");
  });

  it("reads Firestore as before when the cache fails", async () => {
    cacheMode.mode = "throws";
    const one = await instance();
    const out = await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    expect(out.periods.length).toBe(12);
  });
});

describe("Missed Classes list: a lab outside the faculty member's lab dates", () => {
  it("is shown greyed with the reason after their dates end, and open before", async () => {
    // The section's faculty incharge gave f1 the Chemistry periods (a2, secB) only up to Thursday 17/12.
    fake.seed(`${C}/sectionLabFacultyWindows/secB_sub2`, { sectionId: "secB", subjectId: "sub2", windowByFaculty: { f1: { from: "2026-09-01", to: "2026-12-17" } } });
    const one = await instance();
    const { periods } = await one.missedPeriods(asFirestore(fake), "c1", WHO, NOW);
    const chem = periods.filter((p) => p.assignmentId === "a2");
    const after = chem.filter((p) => p.date > "2026-12-17");
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((p) => p.blocked === "This lab is not yours on this date - the section's faculty incharge set your teaching dates for it.")).toBe(true);
    // Wednesday 16/12 is inside the dates (Thursday 17/12 stays blocked for the approved leave).
    expect(chem.filter((p) => p.date === "2026-12-16").every((p) => !p.blocked)).toBe(true);
    // Physics (a1) has no lab dates: unaffected.
    expect(periods.filter((p) => p.assignmentId === "a1" && p.date !== "2026-12-17").every((p) => !p.blocked)).toBe(true);
  });
});
