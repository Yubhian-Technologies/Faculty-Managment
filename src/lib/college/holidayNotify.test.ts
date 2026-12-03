import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn() }));
import { scopedHolidayRecipients } from "./holidayNotify";

const sections = [
  { year: 1, department: "BASIC SCIENCE", name: "A", secondaryDepartments: ["CSE"] },
  { year: 2, department: "CSE", name: "A" },
  { year: 2, department: "ECE", name: "A" },
];
const students = [
  { uid: "s-cse1", year: 1, department: "BASIC SCIENCE", secondaryDepartment: "CSE", section: "A" }, // feeds CSE
  { uid: "s-cse2", year: 2, department: "CSE", section: "A" },
  { uid: "s-ece2", year: 2, department: "ECE", section: "A" },
  { year: 2, department: "CSE", section: "A" }, // no login - nobody to tell
];
const faculty = [{ userUid: "f-cse", department: "CSE" }, { userUid: "f-ece", department: "ECE" }];

describe("scopedHolidayRecipients", () => {
  it("a branch holiday reaches that branch's classes (incl. the 1st year it feeds) and its faculty only", () => {
    expect(scopedHolidayRecipients({ departments: ["CSE"] }, students, sections, faculty).sort())
      .toEqual(["f-cse", "s-cse1", "s-cse2"]);
  });

  it("a years-only holiday reaches those years' students and no faculty", () => {
    expect(scopedHolidayRecipients({ years: [2] }, students, sections, faculty).sort()).toEqual(["s-cse2", "s-ece2"]);
  });

  it("a students-only branch holiday leaves the faculty out", () => {
    expect(scopedHolidayRecipients({ departments: ["ECE"], appliesTo: "STUDENTS" }, students, sections, faculty)).toEqual(["s-ece2"]);
  });
});
