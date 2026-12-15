import { describe, expect, it } from "vitest";
import type { TimetableSlot } from "@/types";
import { facultySpans, slotOwnSpan } from "./facultySpans";

const slot = (p: number, merge: boolean, subjectId = "phy"): TimetableSlot =>
  ({ id: `${p}`, periodNumber: p, subjectId, mergeWithNext: merge || undefined, day: "TUE" }) as unknown as TimetableSlot;

describe("facultySpans", () => {
  const periods = [1, 2, 3, 4, 5, 6, 7];
  it("merges P5-P6 and cuts at the short break after P6", () => {
    const slots = [slot(5, true), slot(6, true), slot(7, false)];
    const { spans, skipped } = facultySpans(periods, (p) => slots.filter((s) => s.periodNumber === p), () => new Set([4, 6]));
    expect(spans.get(4)).toBe(2);
    expect([...skipped]).toEqual([5]);
  });
  it("does not merge unflagged neighbours", () => {
    const slots = [slot(1, false), slot(2, false)];
    expect(facultySpans(periods, (p) => slots.filter((s) => s.periodNumber === p), () => new Set()).spans.size).toBe(0);
  });
});

describe("slotOwnSpan", () => {
  const periods = [1, 2, 3, 4];
  const own = (assignmentId: string, p: number) => ({ assignmentId, periodNumber: p }) as unknown as TimetableSlot;
  it("stops at the slot's own last period when the wide cell belongs to another class", () => {
    // Period 3 holds a third-year lab (period 3 only) beside a first-year lab over periods 3-4 that widens the cell.
    const all = [own("em", 3), own("idea", 3), own("idea", 4)];
    const at = (p: number) => all.filter((s) => s.periodNumber === p);
    expect(slotOwnSpan(periods, at, 2, 2, all[0])).toBe(1);
    expect(slotOwnSpan(periods, at, 2, 2, all[1])).toBe(2);
  });
  it("follows the slot through every period it really occupies", () => {
    const all = [own("lab", 2), own("lab", 3), own("lab", 4)];
    const at = (p: number) => all.filter((s) => s.periodNumber === p);
    expect(slotOwnSpan(periods, at, 1, 3, all[0])).toBe(3);
  });
});
