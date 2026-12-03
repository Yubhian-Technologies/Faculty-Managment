import { describe, expect, it } from "vitest";
import { classScopeOf, cleanHolidayScope, holidayAppliesToClass, holidayAppliesToFaculty, holidayScopeLabel } from "./holidayScope";
import { noClassReason } from "@/lib/studentAttendance/classDay";

const eceIII = classScopeOf({ year: 3, department: "ECE" });
const cseII = classScopeOf({ year: 2, department: "CSE" });
const bsFeedingCse = classScopeOf({ year: 1, department: "BASIC SCIENCE", secondaryDepartments: ["CSE"] });

describe("holidays for some years / branches only", () => {
  it("a whole-college holiday closes every class and is every faculty member's day off", () => {
    expect(holidayAppliesToClass({}, eceIII)).toBe(true);
    expect(holidayAppliesToClass({}, null)).toBe(true);
    expect(holidayAppliesToFaculty({}, "ECE")).toBe(true);
    expect(holidayAppliesToFaculty({ appliesTo: "STUDENTS" }, "ECE")).toBe(false);
  });

  it("closes only the matching classes (year AND branch)", () => {
    const h = { years: [3], departments: ["ECE"] };
    expect(holidayAppliesToClass(h, eceIII)).toBe(true);
    expect(holidayAppliesToClass(h, classScopeOf({ year: 2, department: "ECE" }))).toBe(false);
    expect(holidayAppliesToClass(h, cseII)).toBe(false);
    expect(holidayAppliesToClass(h, null)).toBe(false); // a college-wide question: other classes run
  });

  it("years only = every branch's year; branch only = every year of that branch", () => {
    expect(holidayAppliesToClass({ years: [2] }, cseII)).toBe(true);
    expect(holidayAppliesToClass({ years: [2] }, eceIII)).toBe(false);
    expect(holidayAppliesToClass({ departments: ["ece"] }, eceIII)).toBe(true); // names compared case-insensitively
  });

  it("a 1st-year section counts as the branch it feeds", () => {
    expect(holidayAppliesToClass({ years: [1], departments: ["CSE"] }, bsFeedingCse)).toBe(true);
  });

  it("faculty: off only when their branch is named; a years-only holiday is for students alone", () => {
    expect(holidayAppliesToFaculty({ years: [3], departments: ["ECE"] }, "ECE")).toBe(true);
    expect(holidayAppliesToFaculty({ years: [3], departments: ["ECE"] }, "CSE")).toBe(false);
    expect(holidayAppliesToFaculty({ years: [3] }, "ECE")).toBe(false);
    expect(holidayAppliesToFaculty({ departments: ["ECE"] }, null)).toBe(false);
    expect(holidayAppliesToFaculty({ departments: ["ECE"], appliesTo: "STUDENTS" }, "ECE")).toBe(false);
  });

  it("the class-day check uses it", () => {
    const calendar = { workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"] as const, summerBreaks: [], holidays: [{ dateKey: "2026-12-07", name: "Industrial Visit", years: [3], departments: ["ECE"] }] };
    const base = { dateISO: "2026-12-07", ...calendar, workingDays: [...calendar.workingDays] };
    expect(noClassReason({ ...base, who: eceIII })).toBe("Holiday: Industrial Visit");
    expect(noClassReason({ ...base, who: cseII })).toBeNull();
    expect(noClassReason(base)).toBeNull();
  });

  it("cleans the request: real years, the college's own branch names", () => {
    expect(cleanHolidayScope({ years: [3, 1, 3], departments: ["ece"] }, ["ECE", "CSE"])).toEqual({ ok: true, years: [1, 3], departments: ["ECE"] });
    expect(cleanHolidayScope({ years: [0] }, [])).toEqual({ ok: false, error: "Select valid years." });
    expect(cleanHolidayScope({ departments: ["MECH"] }, ["ECE"]).ok).toBe(false);
    expect(cleanHolidayScope({}, [])).toEqual({ ok: true, years: [], departments: [] });
  });

  it("labels", () => {
    expect(holidayScopeLabel({ years: [1, 3], departments: ["CSE", "ECE"] })).toBe("Year I, III · CSE, ECE");
    expect(holidayScopeLabel({})).toBe("");
  });
});
