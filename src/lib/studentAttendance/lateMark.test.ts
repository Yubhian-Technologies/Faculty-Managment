import { describe, expect, it } from "vitest";
import { cleanLateMarkDays, daysBetween, groupMissedPeriods, lateMarkBlock, lateMarkDates, parseLateMark, permissionCoversPeriod } from "./lateMark";

const base = { date: "2026-11-24", today: "2026-11-26", nowMinutes: 10 * 60, days: 3, closeTime: "16:30", onLeave: false, permissionCovers: false };

describe("Late Marking", () => {
  it("days back: 0..30, default kept by the caller", () => {
    expect(cleanLateMarkDays(3)).toBe(3);
    expect(cleanLateMarkDays(0)).toBe(0);
    expect(cleanLateMarkDays(7)).toBe(7);
    expect(cleanLateMarkDays(30)).toBe(30);
    expect(cleanLateMarkDays(31)).toBeNull();
    expect(cleanLateMarkDays(-1)).toBeNull();
    expect(cleanLateMarkDays(1.5)).toBeNull();
  });

  it("a reason is required; absent = not a late mark", () => {
    expect(parseLateMark(undefined)).toBeNull();
    expect(parseLateMark({ reason: "  Network down  " })).toEqual({ reason: "Network down" });
    expect(() => parseLateMark({ reason: " " })).toThrow(/reason/);
    expect(parseLateMark({ reason: "x".repeat(900) })!.reason).toHaveLength(500);
  });

  it("dates reach back N days, newest first, across a month end", () => {
    expect(lateMarkDates("2026-12-01", 2)).toEqual(["2026-12-01", "2026-11-30", "2026-11-29"]);
    expect(daysBetween("2026-11-29", "2026-12-01")).toBe(2);
  });

  it("refuses: off, future, too old, still open today, on leave, covered by a permission", () => {
    expect(lateMarkBlock(base)).toBeNull();
    expect(lateMarkBlock({ ...base, days: 0 })).toMatch(/turned off/);
    expect(lateMarkBlock({ ...base, date: "2026-11-27" })).toMatch(/not happened/);
    expect(lateMarkBlock({ ...base, date: "2026-11-22" })).toMatch(/up to 3 days/);
    expect(lateMarkBlock({ ...base, date: "2026-11-23" })).toBeNull();
    expect(lateMarkBlock({ ...base, date: "2026-11-26", nowMinutes: 16 * 60 })).toMatch(/still open/);
    expect(lateMarkBlock({ ...base, date: "2026-11-26", nowMinutes: 16 * 60 + 30 })).toBeNull();
    expect(lateMarkBlock({ ...base, onLeave: true })).toMatch(/leave/);
    expect(lateMarkBlock({ ...base, permissionCovers: true })).toMatch(/permission/);
  });

  it("a permission blocks only when it covers the whole class", () => {
    expect(permissionCoversPeriod({ fromTime: "09:00", toTime: "10:00" }, { startTime: "09:00", endTime: "09:50" })).toBe(true);
    expect(permissionCoversPeriod({ fromTime: "09:30", toTime: "10:30" }, { startTime: "09:00", endTime: "09:50" })).toBe(false);
  });

  it("groups consecutive lab periods into one block while keeping theory periods separate", () => {
    const slot = (p: number, start: string, end: string, extra: Record<string, unknown> = {}) => ({
      date: "2026-11-21",
      assignmentId: "a-lab",
      periodNumber: p,
      startTime: start,
      endTime: end,
      subjectName: "Python Programming",
      sectionId: "sec1",
      sectionName: "IT-D",
      department: "Information Technology",
      year: 2,
      draft: false,
      subjectType: "PRACTICAL",
      ...extra,
    });

    const grouped = groupMissedPeriods([
      slot(2, "09:50", "10:40", { draft: true }),
      slot(3, "10:40", "11:30"),
      slot(4, "11:30", "12:20"),
      slot(5, "13:30", "14:20", { assignmentId: "a-th", subjectName: "DBMS", subjectType: "THEORY" }),
      slot(6, "14:20", "15:10", { assignmentId: "a-th", subjectName: "DBMS", subjectType: "THEORY" }),
    ]);

    expect(grouped).toHaveLength(3);
    expect(grouped[0]).toMatchObject({
      assignmentId: "a-lab",
      periodNumbers: [2],
      startTime: "09:50",
      endTime: "12:20",
      draft: true,
    });
    expect(grouped[1]).toMatchObject({
      assignmentId: "a-lab",
      periodNumbers: [3, 4],
      startTime: "11:00",
      endTime: "12:40",
    });
    // Two back-to-back theory hours of one class are marked late together too.
    expect(grouped[2].periodNumbers).toEqual([5, 6]);
  });

  it("never joins two periods across a Lunch or Short Break, however consecutive their numbers", () => {
    const slot = (p: number, startTime: string, endTime: string) => ({
      date: "2026-12-18", assignmentId: "ravi-cse-a", periodNumber: p, startTime, endTime, subjectName: "DAA",
      sectionId: "cse-a", sectionName: "CSE-A", department: "CSE", year: 2, draft: false, subjectType: "PRACTICAL",
    });
    // Period 4 ends 12:40, Lunch, Period 5 starts 13:30 - two classes.
    const lunch = groupMissedPeriods([slot(4, "11:50", "12:40"), slot(5, "13:30", "14:20")]);
    expect(lunch.map((g) => g.periodNumbers)).toEqual([[4], [5]]);
    expect(lunch[0]).toMatchObject({ startTime: "11:50", endTime: "12:40" });
    expect(lunch[1]).toMatchObject({ startTime: "13:30", endTime: "14:20" });
    // A short break between P2 and P3 splits them too; P3 -> P4 touch, so they stay one block.
    const short = groupMissedPeriods([slot(2, "09:50", "10:40"), slot(3, "11:00", "11:50"), slot(4, "11:50", "12:40")]);
    expect(short.map((g) => g.periodNumbers)).toEqual([[2], [3, 4]]);
  });

  it("does not merge blocked periods with unblocked ones, or separate batches/dates", () => {
    const slot = (p: number, extra: Record<string, unknown> = {}) => ({
      date: "2026-11-21",
      assignmentId: "a-lab",
      periodNumber: p,
      startTime: `0${p}:00`,
      endTime: `0${p + 1}:00`,
      subjectName: "Workshop",
      sectionId: "sec1",
      sectionName: "IT-B",
      department: "Information Technology",
      year: 1,
      draft: false,
      subjectType: "PRACTICAL",
      ...extra,
    });

    const grouped = groupMissedPeriods([
      slot(2, { blocked: "You had a permission for the whole of this class, so it was not yours to take." }),
      slot(3),
      slot(4),
      slot(6, { labBatch: "B1" }),
      slot(7, { labBatch: "B2" }),
    ]);

    expect(grouped.map((g) => g.periodNumbers)).toEqual([[2], [3, 4], [6], [7]]);
    expect(grouped[0].blocked).toBeTruthy();
    expect(grouped[1].blocked).toBeUndefined();
  });

  it("deduplicates repeated entries for the same assignment, date, period and batch", () => {
    const slot = (extra: Record<string, unknown> = {}) => ({
      date: "2026-12-12",
      assignmentId: "eSJAgGKCqJY4A66L9Mlm",
      periodNumber: 5,
      startTime: "13:30",
      endTime: "14:20",
      subjectName: "DBMS",
      sectionId: "sec1",
      sectionName: "CSE-A",
      department: "CSE",
      year: 2,
      draft: false,
      subjectType: "THEORY",
      ...extra,
    });
    const grouped = groupMissedPeriods([slot(), slot({ draft: true })]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ assignmentId: "eSJAgGKCqJY4A66L9Mlm", date: "2026-12-12", periodNumbers: [5], draft: true });
  });
});
