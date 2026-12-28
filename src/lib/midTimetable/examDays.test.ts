import { describe, expect, it } from "vitest";
import { classScopeOf } from "@/lib/college/holidayScope";
import { noClassReason } from "@/lib/studentAttendance/classDay";
import { examDaysOf, MID_EXAM_REASON } from "./examDays";

const slot = (date: string) => ({ date, sessionId: "S1", subjectId: "m", subjectCode: "M", subjectName: "Maths" });
const examDays = examDaysOf([
  { courseIds: ["btech"], year: 2, status: "PUBLISHED", slots: [slot("2026-11-16")] },
  { courseIds: ["btech"], year: 3, status: "DRAFT", slots: [slot("2026-11-16")] },
]);
const reason = (dateISO: string, section?: { courseId: string; year: number; department: string }) =>
  noClassReason({ dateISO, workingDays: ["MON", "TUE"], holidays: [], summerBreaks: [], examDays, who: section ? classScopeOf(section) : null });

describe("no class work on Mid exam days", () => {
  it("closes every branch of the course + year writing", () => {
    expect(reason("2026-11-16", { courseId: "btech", year: 2, department: "CSE" })).toBe(MID_EXAM_REASON);
    expect(reason("2026-11-16", { courseId: "btech", year: 2, department: "ECE" })).toBe(MID_EXAM_REASON);
  });
  it("leaves other years, other courses and other dates open", () => {
    expect(reason("2026-11-16", { courseId: "btech", year: 3, department: "CSE" })).toBeNull(); // draft only
    expect(reason("2026-11-16", { courseId: "mtech", year: 2, department: "CSE" })).toBeNull();
    expect(reason("2026-11-17", { courseId: "btech", year: 2, department: "CSE" })).toBeNull();
  });
  it("never closes a college-wide question", () => {
    expect(reason("2026-11-16")).toBeNull();
  });
});
