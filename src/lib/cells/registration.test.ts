import { describe, expect, it } from "vitest";
import { attendanceOf, attendanceSummary, cleanAnswers, formInputSchema, formState, istNowKey, profileOf, studentEligible, type FormField } from "./registration";

const form = { publishAt: "2026-12-20T09:00", closeAt: "2026-12-22T18:00" };

describe("formState", () => {
  it("is scheduled before it opens, open between, closed after", () => {
    expect(formState(form, "2026-12-19T09:00")).toBe("SCHEDULED");
    expect(formState(form, "2026-12-20T09:00")).toBe("OPEN");
    expect(formState(form, "2026-12-22T17:59")).toBe("OPEN");
    expect(formState(form, "2026-12-22T18:00")).toBe("CLOSED");
  });
  it("is closed when the coordinator closed it early", () => expect(formState({ ...form, closed: true }, "2026-12-21T10:00")).toBe("CLOSED"));
  it("reads the clock as an IST key", () => expect(istNowKey(new Date("2026-12-27T00:00:00Z"))).toBe("2026-12-27T05:30"));
});

describe("studentEligible", () => {
  const event = { years: [2, 3], departments: ["CSE", "IT"] };
  it("needs the year and the department", () => {
    expect(studentEligible({ year: 2, department: "CSE" }, event)).toBe(true);
    expect(studentEligible({ year: 1, department: "CSE" }, event)).toBe(false);
    expect(studentEligible({ year: 2, department: "ECE" }, event)).toBe(false);
  });
  it("counts a secondary department and no departments named as everyone", () => {
    expect(studentEligible({ year: 2, department: "BASIC SCIENCE", secondaryDepartment: "IT" }, event)).toBe(true);
    expect(studentEligible({ year: 2, department: "ECE" }, { years: [2], departments: [] })).toBe(true);
  });
});

describe("answers", () => {
  const fields: FormField[] = [
    { id: "a", label: "Team Name", type: "TEXT", required: true }, { id: "b", label: "Food", type: "SELECT", required: false, options: ["Veg", "Non-Veg"] },
    { id: "c", label: "Tools", type: "MULTISELECT", required: false, options: ["X", "Y"] }, { id: "d", label: "Age", type: "NUMBER", required: false },
  ];
  it("keeps only what was asked and checks it", () => {
    expect(cleanAnswers(fields, { a: " Alpha ", b: "Veg", c: ["X", "Z"], d: "20", extra: "no" })).toEqual({ a: "Alpha", b: "Veg", c: ["X"], d: "20" });
  });
  it("refuses a missing required answer, a choice not listed and a non-number", () => {
    expect(() => cleanAnswers(fields, {})).toThrow("Team Name");
    expect(() => cleanAnswers(fields, { a: "x", b: "Other" })).toThrow("Food");
    expect(() => cleanAnswers(fields, { a: "x", d: "abc" })).toThrow("Age");
  });
});

describe("form input and profile", () => {
  const ok = { fields: [], autoFields: ["name", "email"], publishAt: "2026-12-20T09:00", closeAt: "2026-12-22T18:00" };
  it("needs the form to close after it opens and choices for a dropdown", () => {
    expect(formInputSchema.safeParse(ok).success).toBe(true);
    expect(formInputSchema.safeParse({ ...ok, closeAt: "2026-12-20T09:00" }).success).toBe(false);
    expect(formInputSchema.safeParse({ ...ok, fields: [{ id: "q", label: "Pick", type: "SELECT", required: true, options: ["One"] }] }).success).toBe(false);
  });
  it("takes the identity block from the student's record", () => {
    expect(profileOf({ name: "A", email: "a@x", rollNumber: "R1", department: "CSE", year: 2, section: "B", mobileNo: "9000000000" })).toEqual({ name: "A", email: "a@x", regdNo: "R1", branch: "CSE", year: "2", section: "B", mobile: "9000000000" });
  });
});

describe("attendance", () => {
  const mark = (status: "PRESENT" | "LATE" | "ABSENT") => ({ attendance: { status, markedAt: "2026-12-22T10:00:00Z", markedByUid: "u", markedByName: "N" } });
  it("reads a legacy check-in as Present and no record as Not Marked", () => {
    expect(attendanceOf({ checkedInAt: "2026-12-22T10:00:00Z" })?.status).toBe("PRESENT");
    expect(attendanceOf({})).toBeNull();
    expect(attendanceOf({ ...mark("ABSENT"), checkedInAt: "2026-12-22T10:00:00Z" })?.status).toBe("ABSENT");
  });
  it("counts each status and the attendance percent", () => {
    expect(attendanceSummary([mark("PRESENT"), mark("LATE"), mark("ABSENT"), {}])).toEqual({ registered: 4, present: 1, late: 1, absent: 1, notMarked: 1, percent: 50 });
    expect(attendanceSummary([]).percent).toBeNull();
  });
});
