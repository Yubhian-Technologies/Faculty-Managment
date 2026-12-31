import { describe, expect, it } from "vitest";
import { fromStored, readSemesterDates, sameSemesterDates, toStored } from "./semesterDates";
import { classRunsOn } from "./semesterPhase";

const base = { semester: 1, startDate: "2026-08-17", classWorkStart: "2026-08-17", classWorkEnd: "2026-12-25", endDate: "2027-01-09" };
const read = (classWorkExtendedTo?: string) => readSemesterDates({ ...base, classWorkExtendedTo });

describe("Class-Work Extended To", () => {
  it("runs class work to the extended date and keeps the date it was extended from", () => {
    const r = read("2026-12-30");
    expect(r.ok && r.dates).toMatchObject({ classWorkEnd: "2026-12-30", classWorkPlannedEnd: "2026-12-25" });
  });

  it("changes nothing when left blank", () => {
    const r = read("");
    expect(r.ok && r.dates.classWorkEnd).toBe("2026-12-25");
    expect(r.ok && "classWorkPlannedEnd" in r.dates).toBe(false);
  });

  it("must be after the Class-Work End and not after the Semester End", () => {
    expect(read("2026-12-25").ok).toBe(false);
    expect(read("2027-01-10").ok).toBe(false);
  });

  it("survives saving and reading, makes the added days class days, and counts as a change of dates", () => {
    const extended = read("2026-12-30"), plain = read();
    if (!extended.ok || !plain.ok) throw new Error("unreadable dates");
    expect(fromStored(toStored([extended.dates]))).toEqual([extended.dates]);
    const timing = { semesters: toStored([extended.dates]) } as unknown as Parameters<typeof classRunsOn>[0];
    expect(classRunsOn(timing, "2026-12-29", 1, null)).toBe(true);
    expect(classRunsOn(timing, "2026-12-31", 1, null)).toBe(false);
    expect(sameSemesterDates([extended.dates], [{ ...plain.dates, classWorkEnd: "2026-12-30" }])).toBe(false);
  });
});
