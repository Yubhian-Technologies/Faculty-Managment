import { describe, expect, it } from "vitest";
import { groupTodayPeriods, isPeriodSubmitted } from "./page";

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
  it("shows one subject's back-to-back periods as one session, even under two assignments", () => {
    const of = (n: number, a: string, subjectId: string) => ({ ...period(n, a, false), subjectId });
    expect(numbers([of(1, "a1", "s1"), of(2, "a2", "s1")])).toEqual([[1, 2]]);
    expect(numbers([of(1, "a1", "s1"), of(2, "a2", "s2")])).toEqual([[1], [2]]);
  });
  it("keeps periods separated by a break as independent slots", () => {
    const p2 = { ...period(2, "a1", false), subjectId: "s1", startTime: "10:00", endTime: "10:50" };
    const p3 = { ...period(3, "a1", false), subjectId: "s1", startTime: "11:00", endTime: "11:50" };
    expect(numbers([p2, p3])).toEqual([[2], [3]]);
  });
});

describe("isPeriodSubmitted", () => {
  const open = { session: null, sessionStatus: null };
  it("an hour posted earlier, or by a colleague, is not sent again with the rest of its block", () => {
    expect(isPeriodSubmitted({ ...open, sessionStatus: "SUBMITTED" })).toBe(true);
    expect(isPeriodSubmitted({ ...open, sharedSubmittedBy: "A colleague" })).toBe(true);
    expect(isPeriodSubmitted(open, { status: "SUBMITTED" } as never)).toBe(true);
    expect(isPeriodSubmitted(open, { status: "DRAFT" } as never)).toBe(false);
    expect(isPeriodSubmitted(open)).toBe(false);
  });
});
