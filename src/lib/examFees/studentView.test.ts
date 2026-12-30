import { describe, expect, it } from "vitest";
import { daysLeftText, examMonthLabel, feeSteps, payBlocker } from "./studentView";

const slabs = [{ lastDate: "2027-01-05", fine: 200 }, { lastDate: "2027-01-08", fine: 500 }];

describe("exam fee steps on the student page", () => {
  it("marks today's step and counts its days, today included", () => {
    const r = feeSteps("2027-01-01", slabs, "2026-12-30");
    expect(r.steps.map((s) => s.state)).toEqual(["current", "later", "later"]);
    expect(r.current).toMatchObject({ until: "2027-01-01", fine: 0 });
    expect(r.daysLeft).toBe(3);
    expect(feeSteps("2027-01-01", slabs, "2027-01-01").daysLeft).toBe(1);
  });

  it("moves to the late fee step, then closes", () => {
    const late = feeSteps("2027-01-01", slabs, "2027-01-02");
    expect(late.steps.map((s) => s.state)).toEqual(["past", "current", "later"]);
    expect(late.current?.fine).toBe(200);
    const closed = feeSteps("2027-01-01", slabs, "2027-01-09");
    expect(closed.current).toBeNull();
    expect(closed.steps.every((s) => s.state === "past")).toBe(true);
    expect(feeSteps("2027-01-01", [], "2027-01-02").current).toBeNull();
  });

  it("says why Pay is off, and labels", () => {
    expect(payBlocker(0, true, true)).toBe("Select at least one subject.");
    expect(payBlocker(2, true, false)).toBe("Tick the declaration to pay.");
    expect(payBlocker(2, false, false)).toBe("");
    expect(payBlocker(2, true, true)).toBe("");
    expect(daysLeftText(1)).toBe("Last day today");
    expect(daysLeftText(4)).toBe("4 days left");
    expect(examMonthLabel("2027-01")).toBe("January 2027");
  });
});
