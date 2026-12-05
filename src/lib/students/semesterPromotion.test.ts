import { describe, expect, it } from "vitest";
import { firstSemesterOf, promotionVerdict, promotionWindow } from "./semesterPromotion";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const sem = (semester: number, start: string, end: string) => ({ semester, startDate: d(start), classWorkStart: d(start), classWorkEnd: d(end), endDate: d(end), academicYear: "2026-27" });
const timing = { semesters: [sem(1, "2026-07-01", "2026-11-30"), sem(2, "2027-01-05", "2027-05-30")] };
const at = (iso: string) => new Date(`${iso}T06:00:00Z`);

describe("promotionWindow", () => {
  it("opens between two semesters of a year", () => {
    expect(promotionWindow(timing as never, at("2026-12-10"))).toMatchObject({ ok: true, from: 1, to: 2, endedOn: "2026-11-30" });
  });
  it("is closed while a semester is running", () => {
    const w = promotionWindow(timing as never, at("2026-10-01"));
    expect(w).toMatchObject({ ok: false });
    expect(!w.ok && w.reason).toMatch(/Semester 1 is still running/);
  });
  it("points to Year Promotion after the last semester of the year", () => {
    const w = promotionWindow(timing as never, at("2027-06-15"));
    expect(w).toMatchObject({ ok: false });
    expect(!w.ok && w.reason).toMatch(/Year Promotion/);
  });
  it("has nothing to promote without semester dates", () => {
    expect(promotionWindow({ semesters: [] } as never, at("2026-12-10"))).toMatchObject({ ok: false });
  });
});

describe("promotionVerdict", () => {
  it("promotes Regular students, backlogs or not, and those with no stored semester yet", () => {
    expect(promotionVerdict({ status: "REGULAR" }, 1, 2).eligible).toBe(true);
    expect(promotionVerdict({ status: "REGULAR", currentSemester: 1 }, 1, 2).eligible).toBe(true);
  });
  it("never promotes detained, discontinued or graduated students", () => {
    for (const status of ["DETAINED", "DISCONTINUED", "GRADUATED"]) expect(promotionVerdict({ status }, 1, 2).eligible).toBe(false);
  });
  it("does not promote twice, or a student behind the semester", () => {
    expect(promotionVerdict({ status: "REGULAR", currentSemester: 2 }, 1, 2)).toMatchObject({ eligible: false, alreadyPromoted: true });
    expect(promotionVerdict({ status: "REGULAR", currentSemester: 0 }, 1, 2).eligible).toBe(false);
  });
});

describe("firstSemesterOf", () => {
  it("is the lowest semester of the year", () => {
    expect(firstSemesterOf({ semesters: [sem(4, "2027-01-01", "2027-05-01"), sem(3, "2026-07-01", "2026-11-01")] } as never)).toBe(3);
    expect(firstSemesterOf(null)).toBeNull();
  });
});
