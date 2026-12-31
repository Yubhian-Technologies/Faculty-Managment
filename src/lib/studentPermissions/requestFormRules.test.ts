import { describe, expect, it } from "vitest";
import { daysBetween, dayListOf, formProblems, hasEmptyDay, hoursUntil, periodsToSend, requiredMissing, type FormContext, type FormValues } from "./requestFormRules";

const base: FormValues = {
  categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", otherCategory: "", title: "Hackathon", description: "Finals", fromDate: "2026-12-28", toDate: "2026-12-28",
  allPeriods: true, periods: [], perDay: false, byDate: {}, proofCount: 1, studentCount: 0,
};
const student: FormContext = { mode: "student", calendar: { from: "2026-07-20", to: "2027-05-08" }, needsProof: true };
const v = (extra: Partial<FormValues>): FormValues => ({ ...base, ...extra });

describe("dates", () => {
  it("counts both ends, and is 0 for a missing or backwards range", () => {
    expect(daysBetween("2026-12-28", "2026-12-28")).toBe(1);
    expect(daysBetween("2026-12-28", "2026-12-30")).toBe(3);
    expect(daysBetween("2026-12-30", "2026-12-28")).toBe(0);
    expect(daysBetween("", "2026-12-28")).toBe(0);
  });
  it("lists the days of a short range only", () => {
    expect(dayListOf("2026-12-28", 3)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30"]);
    expect(dayListOf("2026-12-28", 0)).toEqual([]);
    expect(dayListOf("2026-01-01", 61)).toEqual([]);
  });
  it("measures hours to the start of the day in IST, and ignores an incomplete date", () => {
    const now = new Date("2026-12-27T18:30:00Z").getTime(); // 00:00 on 28/12 in IST
    expect(hoursUntil("2026-12-28", now)).toBe(0);
    expect(hoursUntil("2026-12-29", now)).toBe(24);
    expect(hoursUntil("2026-12-2", now)).toBeNull();
  });
});

describe("periods", () => {
  const days = ["2026-12-28", "2026-12-29"];
  it("sends ALL for a whole day, the chosen periods otherwise, and the union of the days' periods per day", () => {
    expect(periodsToSend(v({ allPeriods: true }), days)).toBe("ALL");
    expect(periodsToSend(v({ allPeriods: false, periods: [3, 1] }), days)).toEqual([3, 1]);
    expect(periodsToSend(v({ allPeriods: false, perDay: true, byDate: { "2026-12-28": [2, 1], "2026-12-29": [2, 4] } }), days)).toEqual([1, 2, 4]);
  });
  it("finds a day with no period chosen only when per-day is on", () => {
    expect(hasEmptyDay(v({ allPeriods: false, perDay: true, byDate: { "2026-12-28": [1] } }), days)).toBe(true);
    expect(hasEmptyDay(v({ allPeriods: false, perDay: false }), days)).toBe(false);
  });
});

describe("what is wrong and what is missing", () => {
  it("accepts a complete request", () => {
    expect(formProblems(base, student)).toEqual([]);
    expect(requiredMissing(base, student)).toBeNull();
  });
  it("asks for the first missing thing, in the order of the form", () => {
    expect(requiredMissing(v({ categoryId: "" }), student)).toBe("Choose a permission type");
    expect(requiredMissing(v({ categoryId: "other.custom" }), student)).toBe("Specify the custom permission type");
    expect(requiredMissing(v({ eventLocation: "" }), student)).toBe("Select the event location");
    expect(requiredMissing(v({ title: " " }), student)).toBe("Add a short title");
    expect(requiredMissing(v({ description: "" }), student)).toBe("Describe the purpose");
    expect(requiredMissing(v({ toDate: "2026-12-27" }), student)).toBe("Check the dates");
    expect(requiredMissing(v({ allPeriods: false }), student)).toBe("Choose the periods, or pick Whole day");
    expect(requiredMissing(v({ proofCount: 0 }), student)).toBe("Attach proof (an invitation, registration or letter)");
    expect(requiredMissing(v({ proofCount: 0 }), { ...student, needsProof: false })).toBeNull();
    expect(requiredMissing(base, { ...student, mode: "faculty" })).toBe("Select at least one student");
  });
  it("warns about a backwards range and dates outside the academic calendar while typing", () => {
    expect(formProblems(v({ toDate: "2026-12-27" }), student)).toContain("The end date cannot be before the start date");
    expect(formProblems(v({ toDate: "2027-05-08" }), student)).toEqual([]);
    expect(formProblems(v({ toDate: "2027-05-09" }), student)).toContain("Choose dates within the academic calendar, 20/07/2026 to 08/05/2027");
    expect(formProblems(v({ toDate: "2027-05-09" }), { ...student, calendar: null })).toEqual([]);
    expect(formProblems(v({ toDate: "2028-01-20" }), { ...student, calendar: null })).toContain("At most 366 days per request");
  });
});
