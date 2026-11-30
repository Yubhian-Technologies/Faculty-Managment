import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { checkFacultyPeriodWindow, getFacultyPeriodsForDate } from "./currentPeriod";

// The semester dates gate every period (lib/college/semesterPhase.ts): classes only on class days, posting open
// until the Semester End, the finished semester's timetable never live in the exam weeks or the next semester.

const C = "colleges/c1";
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
// Semester 3: class work 01/07 - 31/10/2026, posting only until 30/11/2026.
const timing = {
  courseId: "co1", year: 2, collegeEndTime: "16:00",
  periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }],
  semesters: [{ semester: 3, startDate: d("2026-07-01"), classWorkStart: d("2026-07-01"), classWorkEnd: d("2026-10-31"), endDate: d("2026-11-30"), academicYear: "2026-27" }],
};
const slot = (semester: number | undefined, extra: Record<string, unknown> = {}) => ({
  facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "sub1", subjectName: "Maths",
  courseId: "co1", year: 2, ...(semester != null ? { semester } : {}), ...extra,
});
const db = (s: Record<string, unknown>) => new FakeFirestore({ [`${C}/timetableSlots/s1`]: s, [`${C}/courseYearTimings/co1_year2`]: timing }) as unknown as FirebaseFirestore.Firestore;
const ist = (iso: string, hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), h - 5, m - 30)); };

describe("periods follow the semester dates", () => {
  it("a class-work Tuesday has the period, open for posting", async () => {
    const p = await getFacultyPeriodsForDate(db(slot(3)), "c1", "f1", "2026-10-06", new Map(), { now: ist("2026-10-06", "09:30") });
    expect(p.map((x) => x.slot.periodNumber)).toEqual([1]);
    expect(p[0].postingClosed).toBeUndefined();
    expect((await checkFacultyPeriodWindow(db(slot(3)), "c1", "f1", "a1", "2026-10-06", ist("2026-10-06", "09:30"))).ok).toBe(true);
  });

  it("after class work (exam weeks) there is no period at all - nothing to post, nothing 'not posted'", async () => {
    expect(await getFacultyPeriodsForDate(db(slot(3)), "c1", "f1", "2026-11-03", new Map(), { now: ist("2026-11-03", "09:30") })).toEqual([]);
    expect(await checkFacultyPeriodWindow(db(slot(3)), "c1", "f1", "a1", "2026-11-03", ist("2026-11-03", "09:30"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("an earlier class day is still postable in Posting Only, and closed after the Semester End", async () => {
    const inPostingOnly = await getFacultyPeriodsForDate(db(slot(3)), "c1", "f1", "2026-10-27", new Map(), { now: ist("2026-11-20", "10:00") });
    expect(inPostingOnly[0]?.postingClosed).toBeUndefined();
    const afterEnd = await getFacultyPeriodsForDate(db(slot(3)), "c1", "f1", "2026-10-27", new Map(), { now: ist("2026-12-02", "10:00") });
    expect(afterEnd[0]?.postingClosed).toMatch(/closed on 30\/11\/2026/);
  });

  it("another semester's or academic year's slot is not held on this semester's class day", async () => {
    expect(await getFacultyPeriodsForDate(db(slot(2)), "c1", "f1", "2026-10-06")).toEqual([]);
    expect(await getFacultyPeriodsForDate(db(slot(3, { academicYear: "2025-26" })), "c1", "f1", "2026-10-06")).toEqual([]);
  });

  it("an untagged (older) slot still runs on class days - nothing that works today stops", async () => {
    expect((await getFacultyPeriodsForDate(db(slot(undefined)), "c1", "f1", "2026-10-06")).length).toBe(1);
  });
});
