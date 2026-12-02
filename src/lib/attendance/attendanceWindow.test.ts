import { describe, expect, it } from "vitest";
import { isManualEditWindowOpen } from "./attendanceWindow";

describe("isManualEditWindowOpen", () => {
  const now = new Date("2026-12-02T06:00:00Z"); // 2 Dec 2026, IST

  it("is open for a day of the current month up to the 25th", () => {
    expect(isManualEditWindowOpen(new Date("2026-12-01T00:00:00+05:30"), now)).toBe(true);
  });

  it("is closed for an earlier month", () => {
    expect(isManualEditWindowOpen(new Date("2026-11-30T00:00:00+05:30"), now)).toBe(false);
  });

  it("is closed, without throwing, for an invalid date (an empty date box)", () => {
    expect(isManualEditWindowOpen(new Date("T00:00:00"), now)).toBe(false);
  });
});
