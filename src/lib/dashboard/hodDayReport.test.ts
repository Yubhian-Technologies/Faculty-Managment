import { describe, expect, it } from "vitest";
import { datesBetween, dayCounts, dayError, rangeError, rollUpHistory, type DayLike } from "./hodDayReport";
import type { ClassCell } from "./hodDashboard";

const cell = (status: ClassCell["status"], faculty: string, extra: Partial<ClassCell> = {}): ClassCell => ({ status, covered: false, subject: "S", faculty, start: "09:00", end: "09:50", ...extra });
const day = (date: string, cells: Record<string, ClassCell>, leave: DayLike["onLeave"] = [], sections = [{ counted: 10, present: 8 }]): DayLike => ({
  date, classes: { cells }, students: { pct: 80, absentAllDay: 1, sections }, onLeave: leave,
});

describe("HOD Day Report rules", () => {
  it("checks a day and a range", () => {
    expect(dayError("2026-11-28", "2026-11-30")).toBeNull();
    expect(dayError("2026-12-01", "2026-11-30")).toMatch(/earlier/);
    expect(dayError("2025-01-01", "2026-11-30")).toMatch(/last 400/);
    expect(dayError("28/11/2026", "2026-11-30")).toMatch(/Select a date/);
    expect(rangeError("2026-11-01", "2026-11-30", "2026-11-30")).toBeNull();
    expect(rangeError("2026-10-30", "2026-11-30", "2026-11-30")).toMatch(/at most 31/);
    expect(rangeError("2026-11-10", "2026-11-01", "2026-11-30")).toMatch(/From date/);
    expect(datesBetween("2026-11-28", "2026-12-01")).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"]);
  });

  it("counts a day: due = posted + not posted; later periods are not due", () => {
    const c = dayCounts(day("2026-11-28", {
      a: cell("POSTED", "A", { flags: { late: { reason: "x" } }, classWork: "Unit 1" }),
      b: cell("POSTED", "B", { flags: { offline: { markedAt: "2026-11-28T10:00" } }, covered: true }),
      c: cell("OVERDUE", "C"),
      d: cell("UPCOMING", "D"),
    }));
    expect(c).toEqual({ due: 3, posted: 2, notPosted: 1, late: 1, offline: 1, edited: 0, covered: 1, noClassWork: 1 });
  });

  it("rolls days up per day and per faculty; half-day leave is 0.5; only in-force adjustments count", () => {
    const d1 = day("2026-11-27", { a: cell("POSTED", "A"), b: cell("OVERDUE", "B") }, [{ name: "C", halfDay: "AN", uncovered: 1 }]);
    const d2 = day("2026-11-28", { a: cell("POSTED", "A", { flags: { late: { reason: "x" } } }), b: cell("POSTED", "B") }, [{ name: "C", halfDay: null, uncovered: 0 }], [{ counted: 10, present: 6 }]);
    const sun = day("2026-11-29", {}, [], []);
    const h = rollUpHistory([d1, d2, sun],
      [{ date: "2026-11-28", kind: "ADJUST", status: "ACCEPTED", fromName: "A", toName: "B" }, { date: "2026-11-28", kind: "ADJUST", status: "DECLINED", fromName: "B", toName: "A" }],
      [{ date: "2026-11-27", name: "B", status: "APPROVED" }, { date: "2026-11-27", name: "A", status: "PENDING_HOD" }]);
    expect(h.days.map((x) => [x.date, x.classDay, x.due, x.posted, x.notPosted, x.adjustments, x.permissions, x.coverMissing])).toEqual([
      ["2026-11-27", true, 2, 1, 1, 0, 1, 1], ["2026-11-28", true, 2, 2, 0, 1, 0, 0], ["2026-11-29", false, 0, 0, 0, 0, 0, 0],
    ]);
    const by = Object.fromEntries(h.faculty.map((f) => [f.name, f]));
    expect(by.A).toMatchObject({ due: 2, posted: 2, notPosted: 0, late: 1, gave: 1, took: 0, permissions: 0 });
    expect(by.B).toMatchObject({ due: 2, posted: 1, notPosted: 1, gave: 0, took: 1, permissions: 1 });
    expect(by.C.leaveDays).toBe(1.5);
    expect(h.totals).toMatchObject({ classDays: 2, due: 4, posted: 3, notPosted: 1, pct: 70, leaveDays: 1.5, adjustments: 1, coverMissing: 1, late: 1 });
    expect(h.faculty[0].name).toBe("B"); // most not posted first
  });
});
