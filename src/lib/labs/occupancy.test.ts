import { describe, expect, it } from "vitest";
import type { CourseYearTiming } from "@/types";
import { timingLookupFrom } from "@/lib/timetable/facultyOverlap";
import { conflictsFor, entriesClash, findClashes, freeWindows, isFreeAt, periodBands, toOccupancyEntry, type LabSlotInput } from "./occupancy";

const timing = (courseId: string, year: number, periods: [number, string, string][]): CourseYearTiming =>
  ({
    id: `${courseId}_year${year}`, courseId, year, collegeStartTime: "08:00", collegeEndTime: "16:00",
    numberOfPeriods: periods.length, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 0, durationMinutes: 0 }, shortBreaks: [],
    periods: periods.map(([period, startTime, endTime]) => ({ period, startTime, endTime })),
  }) as unknown as CourseYearTiming;

// The PDF's two clocks: Year I-II starts 8.50, Year II-II / III-II starts 8.00.
const Y1 = timing("c", 1, [[1, "08:50", "09:40"], [2, "09:40", "10:30"], [3, "10:50", "11:40"], [4, "11:40", "12:30"]]);
const Y3 = timing("c", 3, [[1, "08:00", "08:50"], [2, "08:50", "09:40"], [3, "09:50", "10:40"], [4, "10:40", "11:30"]]);
const lookup = timingLookupFrom([Y1, Y3]);

const slot = (id: string, over: Partial<LabSlotInput>): LabSlotInput => ({
  id, labId: "lab1", day: "MON", periodNumber: 1, courseId: "c", year: 3, sectionId: "A", subjectName: "DL Lab", facultyName: "F", ...over,
});
const entry = (s: LabSlotInput) => toOccupancyEntry(s, lookup, s.sectionId);

describe("toOccupancyEntry", () => {
  it("resolves the clock time from the slot's own course-year", () => {
    const e = entry(slot("s1", { year: 1, periodNumber: 3 }));
    expect(e.time).toBe("10:50-11:40");
    expect(e.startMinutes).toBe(650);
  });

  it("leaves the time empty when the course-year has no timing", () => {
    const e = entry(slot("s1", { courseId: "other" }));
    expect(e.time).toBe("");
    expect(e.startMinutes).toBeNull();
  });
});

describe("clashes are judged on the clock, not the period number", () => {
  it("different sections in the same period of the same year clash", () => {
    const a = entry(slot("a", { sectionId: "A", periodNumber: 3 }));
    const b = entry(slot("b", { sectionId: "B", periodNumber: 3 }));
    expect(entriesClash(a, b, lookup)).toBe(true);
  });

  it("Year 1 period 3 (10:50-11:40) and Year 3 period 4 (10:40-11:30) overlap even though the numbers differ", () => {
    const a = entry(slot("a", { sectionId: "A", year: 1, periodNumber: 3 }));
    const b = entry(slot("b", { sectionId: "B", year: 3, periodNumber: 4 }));
    expect(entriesClash(a, b, lookup)).toBe(true);
  });

  it("the same period number in two years does not clash when the clocks differ", () => {
    const a = entry(slot("a", { sectionId: "A", year: 1, periodNumber: 1 })); // 08:50-09:40
    const b = entry(slot("b", { sectionId: "B", year: 3, periodNumber: 3 })); // 09:50-10:40
    expect(entriesClash(a, b, lookup)).toBe(false);
  });

  it("touching end to start is not a clash", () => {
    const a = entry(slot("a", { sectionId: "A", year: 3, periodNumber: 1 })); // 08:00-08:50
    const b = entry(slot("b", { sectionId: "B", year: 3, periodNumber: 2 })); // 08:50-09:40
    expect(entriesClash(a, b, lookup)).toBe(false);
  });

  it("one section with two faculty (or two batches) in the same period is one class, not a clash", () => {
    const a = entry(slot("a", { sectionId: "A", facultyName: "X" }));
    const b = entry(slot("b", { sectionId: "A", facultyName: "Y" }));
    expect(entriesClash(a, b, lookup)).toBe(false);
  });

  it("different days never clash", () => {
    const a = entry(slot("a", { sectionId: "A", day: "MON" }));
    const b = entry(slot("b", { sectionId: "B", day: "TUE" }));
    expect(entriesClash(a, b, lookup)).toBe(false);
  });

  it("findClashes lists each overlapping pair once", () => {
    const entries = [
      entry(slot("a", { sectionId: "A", periodNumber: 3 })),
      entry(slot("b", { sectionId: "B", periodNumber: 3 })),
      entry(slot("c", { sectionId: "C", periodNumber: 1 })),
    ];
    const clashes = findClashes(entries, lookup);
    expect(clashes).toHaveLength(1);
    expect(clashes[0].slotIds.sort()).toEqual(["a", "b"]);
  });

  it("falls back to the same period number when a clock time cannot be resolved", () => {
    const a = entry(slot("a", { sectionId: "A", courseId: "x", periodNumber: 2 }));
    const b = entry(slot("b", { sectionId: "B", courseId: "x", periodNumber: 2 }));
    expect(entriesClash(a, b, lookup)).toBe(true);
  });
});

describe("conflictsFor - the check before a lab is chosen for a slot", () => {
  const held = [entry(slot("a", { sectionId: "A", year: 3, periodNumber: 3 }))]; // MON 09:50-10:40

  it("names the section already in the lab at that clock time", () => {
    const hits = conflictsFor({ day: "MON", periodNumber: 2, courseId: "c", year: 1, sectionId: "B" }, held, lookup); // Y1 p2 09:40-10:30
    expect(hits.map((h) => h.slotId)).toEqual(["a"]);
  });

  it("ignores the slot being edited and the same section's own class", () => {
    const cell = { day: "MON", periodNumber: 3, courseId: "c", year: 3, sectionId: "A" };
    expect(conflictsFor(cell, held, lookup)).toEqual([]);
    expect(conflictsFor({ ...cell, sectionId: "B" }, held, lookup, new Set(["a"]))).toEqual([]);
  });
});

describe("free windows", () => {
  it("merges the two year clocks into distinct bands, earliest first", () => {
    const bands = periodBands([Y1, Y3]);
    // 08:50-09:40 is Year 1 period 1 AND Year 3 period 2: one shared column.
    expect(bands.map((b) => b.label)).toEqual([
      "08:00-08:50", "08:50-09:40", "09:40-10:30", "09:50-10:40", "10:40-11:30", "10:50-11:40", "11:40-12:30",
    ]);
  });

  it("marks a band busy only when an entry overlaps it", () => {
    const bands = periodBands([Y3]);
    const entries = [entry(slot("a", { periodNumber: 3 }))]; // MON 09:50-10:40
    const free = freeWindows(entries, bands, ["MON", "TUE"]);
    expect(free.filter((w) => w.day === "MON")).toHaveLength(3); // 4 bands, 1 busy
    expect(free.filter((w) => w.day === "TUE")).toHaveLength(4); // untouched day
  });

  it("isFreeAt answers for an arbitrary time", () => {
    const entries = [entry(slot("a", { periodNumber: 3 }))]; // MON 590-640
    expect(isFreeAt(entries, "MON", 600, 620)).toBe(false);
    expect(isFreeAt(entries, "MON", 640, 700)).toBe(true);
    expect(isFreeAt(entries, "TUE", 600, 620)).toBe(true);
  });
});
