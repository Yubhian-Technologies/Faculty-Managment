import { describe, expect, it } from "vitest";
import { pastCutOff, periodsNeedingCover, type TeacherPeriod } from "./notCheckedInClasses";

const p = (n: number, start: string, end: string): TeacherPeriod => ({ slotId: `s${n}`, periodNumber: n, start, end, subject: "Physics", sectionId: "sec", sectionLabel: "I-A" });
const day = [p(1, "09:10", "10:00"), p(3, "11:00", "11:50"), p(6, "14:00", "14:50")];

describe("teachers not checked in", () => {
  it("only after the late cut-off", () => {
    expect(pastCutOff("09:05", "09:05")).toBe(false);
    expect(pastCutOff("09:06", "09:05")).toBe(true);
  });
  it("lists the periods not over yet, none once checked in or on a whole-day leave", () => {
    expect(periodsNeedingCover({ periods: day, now: "10:30", checkedIn: false, leavePart: null }).map((x) => x.periodNumber)).toEqual([3, 6]);
    expect(periodsNeedingCover({ periods: day, now: "10:30", checkedIn: true, leavePart: null })).toEqual([]);
    expect(periodsNeedingCover({ periods: day, now: "10:30", checkedIn: false, leavePart: "FULL" })).toEqual([]);
  });
  it("a half-day leave takes its half", () => {
    expect(periodsNeedingCover({ periods: day, now: "09:30", checkedIn: false, leavePart: "FN" }).map((x) => x.periodNumber)).toEqual([6]);
    expect(periodsNeedingCover({ periods: day, now: "09:30", checkedIn: false, leavePart: "AN" }).map((x) => x.periodNumber)).toEqual([1, 3]);
  });
});
