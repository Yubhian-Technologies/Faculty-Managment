import { describe, expect, it } from "vitest";
import { todayPeriodsOf } from "./attendanceWatch";
import type { DaySession } from "@/lib/studentAttendance/todayStatus";

const session = (periodNumber: number, marks: Record<string, string>): DaySession => ({
  periodNumber, subjectId: "m", subjectName: "Maths", subjectCode: "M", facultyName: "F", labBatch: "",
  marks: Object.fromEntries(Object.entries(marks).map(([k, status]) => [k, { status }])) as DaySession["marks"],
});

describe("todayPeriodsOf", () => {
  it("lists the periods a student was marked in and absent from; On Duty is not an absence", () => {
    const day = [session(2, { s1: "ABSENT" }), session(1, { s1: "PRESENT" }), session(3, { s1: "ON_DUTY" }), session(4, { s2: "ABSENT" })];
    expect(todayPeriodsOf(day, "s1")).toEqual({ marked: [1, 2, 3], absent: [2] });
    expect(todayPeriodsOf(day, "s3")).toEqual({ marked: [], absent: [] });
  });

  it("does not call a period absent when another session of it was attended", () => {
    expect(todayPeriodsOf([session(5, { s1: "ABSENT" }), session(5, { s1: "PRESENT" })], "s1")).toEqual({ marked: [5], absent: [] });
  });
});
