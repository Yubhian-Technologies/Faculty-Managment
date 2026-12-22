import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { checkFacultyPeriodWindow, getFacultyPeriodsForDate } from "./currentPeriod";

// Edge case 4: two CONSECUTIVE periods of the same assignment on the same day
// (e.g. a 2-period lab block). Each must resolve/post independently - saving
// Period 1 must never silently land on Period 2's record (or vice versa), and
// once Period 2 has started, Period 1 must still be reachable by its OWN
// pinned period number (closeTime extends to the course-year's college end
// time, not just the period's own end) - that's what lets the Mark Attendance
// UI group the two periods and submit them together without either one
// getting "stuck".

const C = "colleges/c1";
// Tuesday 2026-10-06 (IST) - matches DAY_BY_JS_DAY mapping in currentPeriod.ts.
const DATE = "2026-10-06";

function seedTwoConsecutivePeriods() {
  return new FakeFirestore({
    [`${C}/timetableSlots/slotP1`]: {
      facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 1,
      sectionId: "sec1", subjectId: "sub1", subjectName: "Chemistry Lab", courseId: "co1", year: 2,
    },
    [`${C}/timetableSlots/slotP2`]: {
      facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 2,
      sectionId: "sec1", subjectId: "sub1", subjectName: "Chemistry Lab", courseId: "co1", year: 2,
    },
    [`${C}/courseYearTimings/co1_year2`]: {
      courseId: "co1", year: 2,
      periods: [
        { period: 1, startTime: "09:00", endTime: "10:00" },
        { period: 2, startTime: "10:00", endTime: "11:00" },
      ],
      collegeEndTime: "16:00", // postable all the way to end of college day
    },
  });
}

// "now" at a given HH:MM on DATE, in IST (UTC+5:30).
function nowAtIST(hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 9, 6, h - 5, m - 30, 0));
}

describe("continuous periods - independent, both postable, neither silently merged", () => {
  let db: FakeFirestore;
  beforeEach(() => { db = seedTwoConsecutivePeriods(); });

  it("lists both periods separately for the day, in order", async () => {
    const periods = await getFacultyPeriodsForDate(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", DATE);
    expect(periods.map((p) => p.slot.periodNumber)).toEqual([1, 2]);
  });

  it("creating a NEW session during Period 1's window resolves to Period 1, not Period 2", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("09:30"));
    expect(check).toMatchObject({ ok: true, slot: { periodNumber: 1 } });
  });

  it("creating a NEW session during Period 2's window resolves to Period 2, not Period 1", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("10:30"));
    expect(check).toMatchObject({ ok: true, slot: { periodNumber: 2 } });
  });

  it("Period 1's own DRAFT is still saveable (pinned by expectedPeriodNumber) even after Period 2 has started", async () => {
    // Re-validating a save against an existing Period-1 session, same as
    // student-attendance/[id]/route.ts PATCH does with existing.periodNumber.
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("10:30"), 1);
    expect(check).toMatchObject({ ok: true, slot: { periodNumber: 1 } });
  });

  it("Period 2 is independently saveable by its own pinned period number at the same moment", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("10:30"), 2);
    expect(check).toMatchObject({ ok: true, slot: { periodNumber: 2 } });
  });

  it("both periods' doc ids are distinct, so submitting one can never overwrite the other", () => {
    const idFor = (p: number) => `a1_${DATE}_${p}`;
    expect(idFor(1)).not.toBe(idFor(2));
  });

  it("before Period 1 has even started, a save pinned to Period 1 is refused as OUTSIDE_WINDOW (BEFORE), not silently accepted", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("08:30"), 1);
    expect(check).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "BEFORE" });
  });

  it("once the block has started (Period 1 running), Period 2 of the same class is saveable too - marked with the block", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("09:30"), 2);
    expect(check).toMatchObject({ ok: true, slot: { periodNumber: 2 } });
  });

  it("before the block starts, its later period is still refused", async () => {
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("08:30"), 2);
    expect(check).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "BEFORE" });
  });
});

describe("a later period of the same assignment that is NOT continuous stays on its own clock", () => {
  it("P1 running does not open P3 when P2 is another class", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotP1`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "sub1", subjectName: "Chemistry", courseId: "co1", year: 2 },
      [`${C}/timetableSlots/slotP3`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 3, sectionId: "sec1", subjectId: "sub1", subjectName: "Chemistry", courseId: "co1", year: 2 },
      [`${C}/courseYearTimings/co1_year2`]: {
        courseId: "co1", year: 2, collegeEndTime: "16:00",
        periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }, { period: 2, startTime: "10:00", endTime: "11:00" }, { period: 3, startTime: "11:00", endTime: "12:00" }],
      },
    });
    const check = await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("09:30"), 3);
    expect(check).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "BEFORE" });
  });

  it("without collegeEndTime, a 3-period consecutive lab (P5-P7) keeps P5 and P6 open during P7 and extends their closeTime to P7", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotP5`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 5, sectionId: "sec1", subjectId: "sub1", subjectName: "Python Lab", courseId: "co1", year: 2 },
      [`${C}/timetableSlots/slotP6`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 6, sectionId: "sec1", subjectId: "sub1", subjectName: "Python Lab", courseId: "co1", year: 2 },
      [`${C}/timetableSlots/slotP7`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 7, sectionId: "sec1", subjectId: "sub1", subjectName: "Python Lab", courseId: "co1", year: 2 },
      [`${C}/courseYearTimings/co1_year2`]: {
        courseId: "co1", year: 2,
        periods: [
          { period: 5, startTime: "13:30", endTime: "14:20" },
          { period: 6, startTime: "14:20", endTime: "15:10" },
          { period: 7, startTime: "15:10", endTime: "16:00" },
        ],
      },
    });
    const list = await getFacultyPeriodsForDate(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", DATE);
    expect(list.map((p) => p.closeTime)).toEqual(["16:00", "16:00", "16:00"]);

    // During P7 (15:30 IST), all three periods (5, 6, 7) are open
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("15:30"), 5)).toMatchObject({ ok: true, slot: { periodNumber: 5 } });
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("15:30"), 6)).toMatchObject({ ok: true, slot: { periodNumber: 6 } });
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("15:30"), 7)).toMatchObject({ ok: true, slot: { periodNumber: 7 } });

    // After P7 (16:15 IST), all three close together
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("16:15"), 5)).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "AFTER" });
  });

  it("across Lunch Break (P4 11:50-12:40, P5 13:30-14:20), closeTime does not extend across lunch and P5 does not open during P4", async () => {
    const db = new FakeFirestore({
      [`${C}/timetableSlots/slotP4`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 4, sectionId: "sec1", subjectId: "sub1", subjectName: "DBMS", courseId: "co1", year: 2 },
      [`${C}/timetableSlots/slotP5`]: { facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: 5, sectionId: "sec1", subjectId: "sub1", subjectName: "DBMS", courseId: "co1", year: 2 },
      [`${C}/courseYearTimings/co1_year2`]: {
        courseId: "co1", year: 2,
        periods: [
          { period: 4, startTime: "11:50", endTime: "12:40" },
          { period: 5, startTime: "13:30", endTime: "14:20" },
        ],
      },
    });
    const list = await getFacultyPeriodsForDate(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", DATE);
    expect(list.map((p) => p.closeTime)).toEqual(["12:40", "14:20"]);

    // During P4 (12:15 IST), P4 is open while post-lunch P5 is still BEFORE window
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("12:15"), 4)).toMatchObject({ ok: true, slot: { periodNumber: 4 } });
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("12:15"), 5)).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "BEFORE" });
    // During P5 (13:45 IST), pre-lunch P4 has closed
    expect(await checkFacultyPeriodWindow(db as unknown as FirebaseFirestore.Firestore, "c1", "f1", "a1", DATE, nowAtIST("13:45"), 4)).toMatchObject({ ok: false, reason: "OUTSIDE_WINDOW", phase: "AFTER" });
  });
});

// Hour 1 is running (09:30) and the faculty submits the whole block: may hour n be posted with it?
describe("which later hours belong to the block of hour 1", () => {
  type Hour = { assignmentId?: string; subjectId?: string; labBatch?: string; crt?: boolean };
  async function at0930(hours: Hour[], settings: Record<string, object> = {}, closeWithPeriod = false) {
    const docs: Record<string, Record<string, unknown>> = {
      [`${C}/courseYearTimings/co1_year2`]: {
        courseId: "co1", year: 2, ...(closeWithPeriod ? {} : { collegeEndTime: "16:00" }),
        periods: [
          { period: 1, startTime: "09:00", endTime: "10:00" },
          { period: 2, startTime: "10:00", endTime: "11:00" },
          { period: 3, startTime: "11:00", endTime: "12:00" },
        ],
      },
    };
    for (const [id, data] of Object.entries(settings)) docs[`${C}/sectionLabBatchSettings/${id}`] = data as Record<string, unknown>;
    hours.forEach((h, i) => {
      docs[`${C}/timetableSlots/s${i + 1}`] = {
        facultyId: "f1", assignmentId: "a1", day: "TUE", periodNumber: i + 1,
        sectionId: "sec1", subjectId: "sub1", subjectName: "Python", courseId: "co1", year: 2, ...h,
        ...(h.crt ? { kind: "CRT" } : {}),
      };
    });
    const db = new FakeFirestore(docs) as unknown as FirebaseFirestore.Firestore;
    const results = await Promise.all(hours.map((h, i) =>
      checkFacultyPeriodWindow(db, "c1", "f1", h.assignmentId ?? "a1", DATE, nowAtIST("09:30"), i + 1)));
    return { db, ok: results.map((r) => r.ok) };
  }

  it("No batch lab, a stale batch label on hour 1 only", async () => {
    expect((await at0930([{ labBatch: "B1" }, {}, {}])).ok).toEqual([true, true, true]);
  });
  it("No batch lab, different stale batch labels on each hour", async () => {
    expect((await at0930([{ labBatch: "B1" }, { labBatch: "B2" }, { labBatch: "B1" }])).ok).toEqual([true, true, true]);
  });
  it("same subject and section under two teaching assignments", async () => {
    expect((await at0930([{}, { assignmentId: "a2" }, { assignmentId: "a2" }])).ok).toEqual([true, true, true]);
  });
  it("another subject right after stays on its own clock", async () => {
    expect((await at0930([{}, { assignmentId: "a2", subjectId: "sub2" }])).ok).toEqual([true, false]);
  });
  it("hours that really take different batches stay apart", async () => {
    const setting = { sec1_sub1: { batchWise: true, batchByPeriod: { TUE_1: "B1", TUE_2: "B2" } } };
    expect((await at0930([{}, {}], setting)).ok).toEqual([true, false]);
  });
  it("without a college end time, every hour of the block closes with the last one", async () => {
    const { db } = await at0930([{ labBatch: "B1" }, {}, { assignmentId: "a2" }], {}, true);
    const list = await getFacultyPeriodsForDate(db, "c1", "f1", DATE);
    expect(list.map((p) => p.closeTime)).toEqual(["12:00", "12:00", "12:00"]);
  });
});
