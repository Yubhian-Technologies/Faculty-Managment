import { describe, expect, it } from "vitest";
import { absentNote, isConfirmed, periodsText, permissionNote, recheckEvery, withdrawText } from "./format";

const periods = [3, 4, 5].map((period) => ({ period, startTime: "10:40", endTime: "11:30" }));

describe("recheckEvery", () => {
  it("keeps checking a pass that can still change, and one not loaded yet", () => {
    expect(recheckEvery(undefined)).toBe(30_000);
    expect(recheckEvery({ status: "PENDING", isExpired: false })).toBe(30_000);
    expect(recheckEvery({ status: "APPROVED", isExpired: false })).toBe(30_000);
  });

  it("stops once nothing can change it", () => {
    for (const status of ["REJECTED", "CANCELLED", "REVOKED"] as const) expect(recheckEvery({ status, isExpired: false })).toBe(false);
    for (const status of ["PENDING", "APPROVED", "EXPIRED"] as const) expect(recheckEvery({ status, isExpired: true })).toBe(false);
  });
});

describe("isConfirmed", () => {
  it("trusts a recent answer only, and not a phone clock that was set back", () => {
    expect(isConfirmed(0, 0)).toBe(true);
    expect(isConfirmed(89_000, 89_000)).toBe(true);
    expect(isConfirmed(90_000, 1_000)).toBe(false); // the phone slept: the timer stopped, the clock did not
    expect(isConfirmed(1_000, 95_000)).toBe(false); // the clock was set back a little
    expect(isConfirmed(-3_600_000, 1_000)).toBe(false); // the clock was set back an hour
  });
});

describe("gate pass wording", () => {
  it("names periods as a person would", () => {
    expect([[], [3], [3, 4], [3, 4, 5], [3, 5], [3, 5, 6]].map(periodsText)).toEqual(["", "Period 3", "Periods 3 and 4", "Periods 3 to 5", "Periods 3 and 5", "Periods 3, 5 and 6"]);
  });

  it("never says a period covered by a permission is marked absent", () => {
    expect(absentNote({ periods })).toBe("Periods 3 to 5 are marked absent.");
    expect(absentNote({ periods, permissionPeriods: [3, 4] })).toBe("Period 5 is marked absent.");
    expect(absentNote({ periods, permissionPeriods: [3, 4, 5] })).toBeNull();
    expect(permissionNote({ permissionPeriods: [] })).toBeNull();
    expect(permissionNote({ permissionPeriods: [4] })).toContain("Period 4 is covered by an approved permission");
  });

  it("says before a withdrawal which periods stay absent and which to attend", () => {
    const text = withdrawText({ status: "APPROVED", periods, lockedIfEnded: [3, 4] });
    expect(text).toContain("Periods 3 and 4 already started and stay marked absent.");
    expect(text).toContain("Attend Period 5");
    expect(withdrawText({ status: "APPROVED", periods, lockedIfEnded: [] })).not.toContain("absent");
    expect(withdrawText({ status: "APPROVED", periods, permissionPeriods: [3], lockedIfEnded: [3] })).not.toContain("marked absent");
    expect(withdrawText({ status: "PENDING", periods, lockedIfEnded: [] })).toContain("request will be cancelled");
  });
});
