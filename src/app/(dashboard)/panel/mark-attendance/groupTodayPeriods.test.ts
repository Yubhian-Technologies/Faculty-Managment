import { describe, expect, it } from "vitest";
import { groupTodayPeriods } from "./page";

const period = (periodNumber: number, assignmentId: string, crt: boolean, sectionId = "sec1") =>
  ({ periodNumber, assignmentId, crt, sectionId, startTime: `${8 + periodNumber}:00`, endTime: `${9 + periodNumber}:00`, labBatch: null }) as unknown as Parameters<typeof groupTodayPeriods>[0][number];
const numbers = (list: Parameters<typeof groupTodayPeriods>[0]) => groupTodayPeriods(list).map((g) => g.periodNumbers);

describe("groupTodayPeriods", () => {
  it("shows back-to-back CRT periods as one session, though each has its own assignment", () => {
    expect(numbers([period(1, "c1", true), period(2, "c2", true), period(3, "c3", true)])).toEqual([[1, 2, 3]]);
  });
  it("keeps apart a gap, another section, and two different subjects", () => {
    expect(numbers([period(1, "c1", true), period(3, "c2", true)])).toEqual([[1], [3]]);
    expect(numbers([period(1, "c1", true), period(2, "c2", true, "sec2")])).toEqual([[1], [2]]);
    expect(numbers([period(1, "a1", false), period(2, "a2", false)])).toEqual([[1], [2]]);
  });
});
