import { describe, expect, it } from "vitest";
import {
  canSetSemesterDates, fromStored, outsideSessionError, planSemesterWrite, readSemesterDates, sameSemesterDates, semesterLabel,
  semesterListError, supersededSemesters, toStored, withSemester, withSemesters, type SemesterDates,
} from "./semesterDates";

const sem = (semester: number, start: string, end: string, cw?: [string, string], academicYear?: string): SemesterDates =>
  ({ semester, start, end, classWorkStart: cw?.[0] ?? start, classWorkEnd: cw?.[1] ?? end, ...(academicYear ? { academicYear } : {}) });

describe("reading a semester's four dates", () => {
  it("defaults blank class-work dates to the semester's own", () => {
    const r = readSemesterDates({ semester: 3, startDate: "2026-07-01", endDate: "2026-11-30", classWorkStart: "", classWorkEnd: "2026-10-31" });
    expect(r).toEqual({ ok: true, dates: sem(3, "2026-07-01", "2026-11-30", ["2026-07-01", "2026-10-31"]) });
  });

  it("refuses dates out of order", () => {
    const bad = (cwStart: string, cwEnd: string) => readSemesterDates({ semester: 3, startDate: "2026-07-01", endDate: "2026-11-30", classWorkStart: cwStart, classWorkEnd: cwEnd });
    expect(bad("2026-06-30", "2026-10-31").ok).toBe(false); // class work before the semester
    expect(bad("2026-08-01", "2026-07-31").ok).toBe(false); // class work ends before it starts
    expect(bad("2026-07-01", "2026-12-01").ok).toBe(false); // class work after the semester ends
    expect(readSemesterDates({ semester: 3, startDate: "2026-07-01" }).ok).toBe(false);
    expect(readSemesterDates({ semester: 0, startDate: "2026-07-01", endDate: "2026-11-30" }).ok).toBe(false);
  });
});

describe("a course-year's list", () => {
  it("needs each semester to start after the previous one ends", () => {
    expect(semesterListError([sem(3, "2026-07-01", "2026-11-30"), sem(4, "2026-12-01", "2027-04-30")])).toBeNull();
    expect(semesterListError([sem(3, "2026-07-01", "2026-11-30"), sem(4, "2026-11-30", "2027-04-30")])).toMatch(/Semester 4 must start after/);
    expect(semesterListError([sem(3, "2026-07-01", "2026-11-30"), sem(3, "2026-12-01", "2027-04-30")])).toMatch(/twice/);
  });

  it("sets one semester, keeping the others", () => {
    const r = withSemester([sem(3, "2026-07-01", "2026-11-30")], sem(4, "2026-12-01", "2027-04-30"));
    expect(r.ok && r.semesters.map((s) => s.semester)).toEqual([3, 4]);
    expect(withSemester([sem(3, "2026-07-01", "2026-11-30")], sem(4, "2026-11-01", "2027-04-30")).ok).toBe(false);
  });

  it("checks the academic year only when it has dates", () => {
    const list = [sem(3, "2026-07-01", "2026-11-30")];
    expect(outsideSessionError(list, { label: "2026-27", startDate: "2026-06-01", endDate: "2027-05-31" })).toBeNull();
    expect(outsideSessionError(list, { label: "2026-27", startDate: "2026-08-01", endDate: "2027-05-31" })).toMatch(/2026-27/);
    expect(outsideSessionError(list, { label: "2026-27" })).toBeNull();
  });

  it("compares dates, not academic years", () => {
    expect(sameSemesterDates([sem(3, "2026-07-01", "2026-11-30", undefined, "2026-27")], [sem(3, "2026-07-01", "2026-11-30")])).toBe(true);
    expect(sameSemesterDates([sem(3, "2026-07-01", "2026-11-30")], [sem(3, "2026-07-01", "2026-11-30", ["2026-07-01", "2026-10-31"])])).toBe(false);
  });
});

describe("history: nothing is lost when next year's dates replace this year's", () => {
  const lastYear = sem(3, "2026-07-01", "2026-11-30", undefined, "2026-27");
  const nextYear = sem(3, "2027-07-01", "2027-11-30");

  it("keeps a finished semester the new list replaces", () => {
    expect(supersededSemesters([lastYear], [nextYear], [], "2027-06-15")).toEqual([lastYear]);
  });

  it("does not keep a semester still running or just re-dated", () => {
    expect(supersededSemesters([lastYear], [nextYear], [], "2026-11-15")).toEqual([]); // not ended yet
    expect(supersededSemesters([lastYear], [{ ...lastYear, classWorkEnd: "2026-10-31" }], [], "2027-06-15")).toEqual([]); // same run
    expect(supersededSemesters([lastYear], [nextYear], [lastYear], "2027-06-15")).toEqual([]); // already kept
  });

  it("plans the write: stamps the academic year, keeps the old one, round-trips the stored shape", () => {
    const w = planSemesterWrite({ semesters: toStored([lastYear]) }, [nextYear], "2027-28", "2027-06-15");
    expect(fromStored(w.semesters)).toEqual([{ ...nextYear, academicYear: "2027-28" }]);
    expect(fromStored(w.pastSemesters)).toEqual([lastYear]);
    // Re-saving the same dates later keeps the academic year they were entered for.
    const again = planSemesterWrite({ semesters: w.semesters }, [nextYear], "2028-29", "2027-08-01");
    expect(fromStored(again.semesters)[0].academicYear).toBe("2027-28");
    expect(again.pastSemesters).toBeUndefined();
  });

  it("reads older records without class-work dates as the semester's own", () => {
    expect(fromStored([{ semester: 3, startDate: new Date("2026-07-01T00:00:00Z"), endDate: new Date("2026-11-30T00:00:00Z") }]))
      .toEqual([sem(3, "2026-07-01", "2026-11-30")]);
  });
});

it("labels continuous semester numbers", () => {
  expect(semesterLabel(5)).toBe("III-I");
  expect(semesterLabel(6)).toBe("III-II");
});

describe("who sets semester dates", () => {
  it("Principal, College Admin (login or seat) and Super Admin; nobody else", () => {
    expect(canSetSemesterDates({ role: "PRINCIPAL" })).toBe(true);
    expect(canSetSemesterDates({ role: "PRINCIPAL", realRole: "COLLEGE_ADMIN" })).toBe(true); // College Admin login
    expect(canSetSemesterDates({ role: "PANEL_MEMBER", realRole: "COLLEGE_ADMIN", roles: ["PRINCIPAL", "PANEL_MEMBER"] })).toBe(true); // seat holder
    expect(canSetSemesterDates({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canSetSemesterDates({ role: "COLLEGE_OFFICE" })).toBe(false);
    expect(canSetSemesterDates({ role: "VICE_PRINCIPAL" })).toBe(false);
    expect(canSetSemesterDates({ role: "HOD", roles: ["HOD"] })).toBe(false);
    expect(canSetSemesterDates(null)).toBe(false);
  });
});

describe("replacing both semesters of a year together", () => {
  // VWU first year: Semester 2 was stored as 14/12/2026 - 09/01/2027 when the calendar moved Semester 1 to end on 06/02/2027.
  const stored = [sem(1, "2026-07-20", "2026-12-12"), sem(2, "2026-12-14", "2027-01-09")];
  const next = [sem(1, "2026-08-24", "2027-02-06", ["2026-08-24", "2027-01-02"]), sem(2, "2027-02-08", "2027-07-24", ["2027-02-08", "2027-06-26"])];

  it("one at a time, the half-way state is refused (the bug)", () => {
    const first = withSemester(stored, next[0]);
    expect(first).toEqual({ ok: false, error: "Semester 2 must start after Semester 1 ends." });
  });

  it("together, only the result is judged, and it replaces both", () => {
    const r = withSemesters(stored, next);
    expect(r).toEqual({ ok: true, semesters: next });
  });

  it("still refuses a result that is wrong, and keeps a semester the list does not mention", () => {
    expect(withSemesters(stored, [sem(1, "2026-08-24", "2027-03-01"), sem(2, "2027-02-08", "2027-07-24")])).toEqual({ ok: false, error: "Semester 2 must start after Semester 1 ends." });
    const kept = withSemesters([sem(3, "2026-07-01", "2026-11-30"), sem(4, "2026-12-16", "2027-05-08")], [sem(4, "2026-12-20", "2027-05-08")]);
    expect(kept).toEqual({ ok: true, semesters: [sem(3, "2026-07-01", "2026-11-30"), sem(4, "2026-12-20", "2027-05-08")] });
  });
});
