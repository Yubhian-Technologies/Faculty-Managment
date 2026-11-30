import { describe, it, expect } from "vitest";
import { resolveCurrentSemester, matchesCurrentSemester, semesterOnDate, SEMESTERS_ENDED } from "@/lib/college/semester";
import type { CourseYearTiming } from "@/types";

function makeTiming(semesters: { semester: number; startDate: Date | string; endDate: Date | string }[]): CourseYearTiming {
  return { semesters } as unknown as CourseYearTiming;
}

describe("resolveCurrentSemester", () => {
  it("returns null when no semesters configured", () => {
    const timing = makeTiming([]);
    expect(resolveCurrentSemester(timing)).toBeNull();
  });

  it("returns the semester whose range contains today", () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5);
    const timing = makeTiming([
      { semester: 3, startDate: start, endDate: end },
    ]);
    expect(resolveCurrentSemester(timing)).toBe(3);
  });

  it("returns the next semester when the date falls between semesters (it is the one being prepared)", () => {
    const timing = makeTiming([
      { semester: 1, startDate: new Date("2025-06-01T00:00:00Z"), endDate: new Date("2025-08-31T00:00:00Z") },
      { semester: 2, startDate: new Date("2025-09-10T00:00:00Z"), endDate: new Date("2025-12-31T00:00:00Z") },
    ]);
    const gapDate = new Date("2025-09-05T12:00:00.000Z");
    expect(resolveCurrentSemester(timing, gapDate)).toBe(2);
    expect(semesterOnDate(timing, gapDate)).toBeNull();
  });

  it("returns the first semester for a date before all semesters", () => {
    const timing = makeTiming([
      { semester: 1, startDate: new Date("2026-01-01T00:00:00Z"), endDate: new Date("2026-03-31T00:00:00Z") },
    ]);
    const pastDate = new Date("2025-12-01T00:00:00.000Z");
    expect(resolveCurrentSemester(timing, pastDate)).toBe(1);
    expect(semesterOnDate(timing, pastDate)).toBeNull();
  });

  it("returns SEMESTERS_ENDED (nothing tagged is current) after all semesters", () => {
    const timing = makeTiming([
      { semester: 1, startDate: new Date("2025-01-01T00:00:00Z"), endDate: new Date("2025-03-31T00:00:00Z") },
    ]);
    const futureDate = new Date("2025-12-01T00:00:00.000Z");
    expect(resolveCurrentSemester(timing, futureDate)).toBe(SEMESTERS_ENDED);
    expect(semesterOnDate(timing, futureDate)).toBeNull();
  });

  it("returns first matching semester when ranges overlap", () => {
    const now = new Date();
    const timing = makeTiming([
      { semester: 1, startDate: new Date(now.getTime() - 86400000), endDate: new Date(now.getTime() + 86400000) },
      { semester: 2, startDate: now, endDate: new Date(now.getTime() + 172800000) },
    ]);
    expect(resolveCurrentSemester(timing)).toBe(1);
  });
});

describe("matchesCurrentSemester", () => {
  it("returns true when itemSemester is null and currentSemester is null", () => {
    expect(matchesCurrentSemester(null, null)).toBe(true);
  });

  it("returns true when itemSemester is null and currentSemester is set", () => {
    expect(matchesCurrentSemester(null, 3)).toBe(true);
  });

  it("returns true when semesters match", () => {
    expect(matchesCurrentSemester(3, 3)).toBe(true);
  });

  it("returns false when semesters don't match", () => {
    expect(matchesCurrentSemester(2, 3)).toBe(false);
  });

  it("returns true when itemSemester is undefined and currentSemester is set", () => {
    expect(matchesCurrentSemester(undefined, 3)).toBe(true);
  });

  it("returns false when itemSemester is a prior semester and currentSemester is set", () => {
    expect(matchesCurrentSemester(1, 2)).toBe(false);
  });
});
