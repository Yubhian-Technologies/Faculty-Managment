import { describe, expect, it } from "vitest";
import { defaultPrepareSemester, prepareSemester } from "./semester";
import { toStored } from "./semesterDates";

// Semester 3: 01/07 - 30/11/2026, class work to 31/10. Semester 4 from 07/12/2026.
const both = { semesters: toStored([
  { semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" },
  { semester: 4, start: "2026-12-07", classWorkStart: "2026-12-07", classWorkEnd: "2027-04-10", end: "2027-04-30" },
]) } as never;
const onlyThree = { semesters: toStored([
  { semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" },
]) } as never;
const at = (iso: string) => new Date(`${iso}T06:00:00Z`);
// What a page gets from the API: Firestore dates as { _seconds }.
const asJson = (t: unknown) => JSON.parse(JSON.stringify(t, function (this: Record<string, unknown>, k, v) { const raw = this[k]; return raw instanceof Date ? { _seconds: raw.getTime() / 1000 } : v; }));

describe("prepareSemester", () => {
  it("is the running semester during class work", () => {
    expect(prepareSemester(both, at("2026-08-01"))).toBe(3);
    expect(prepareSemester(both, at("2026-10-31"))).toBe(3);
  });
  it("moves to the next semester once class work ends (the gap before Semester End)", () => {
    expect(prepareSemester(both, at("2026-11-15"))).toBe(4);
  });
  it("stays on the running semester when no next one is set", () => {
    expect(prepareSemester(onlyThree, at("2026-11-15"))).toBe(3);
  });
  it("between semesters is the next one, as before", () => {
    expect(prepareSemester(both, at("2026-12-02"))).toBe(4);
  });
  it("reads API JSON dates for the page default", () => {
    expect(defaultPrepareSemester([asJson(both)], [3, 4], at("2026-11-15"))).toBe(4);
    expect(defaultPrepareSemester([asJson(both)], [3], at("2026-11-15"))).toBeNull();
  });
});
