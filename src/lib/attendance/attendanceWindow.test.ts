import { describe, expect, it } from "vitest";
import { isManualEditWindowOpen } from "./attendanceWindow";

describe("isManualEditWindowOpen", () => {
  const open = (day: string, today: string) =>
    isManualEditWindowOpen(new Date(`${day}T00:00:00+05:30`), new Date(`${today}T11:30:00+05:30`));

  it("keeps a cycle open from the 25th to the 26th of the next month", () => {
    expect(open("2026-11-25", "2026-12-02")).toBe(true);
    expect(open("2026-11-25", "2026-12-26")).toBe(true);
    expect(open("2026-12-25", "2026-12-29")).toBe(true);
  });

  it("closes a cycle from the 27th", () => {
    expect(open("2026-12-24", "2026-12-27")).toBe(false);
    expect(open("2026-11-24", "2026-12-02")).toBe(false);
  });

  it("crosses the year", () => {
    expect(open("2026-12-25", "2027-01-26")).toBe(true);
    expect(open("2026-12-25", "2027-01-27")).toBe(false);
  });

  it("is closed for a future day", () => {
    expect(open("2026-12-30", "2026-12-29")).toBe(false);
  });

  it("is closed, without throwing, for an invalid date (an empty date box)", () => {
    expect(isManualEditWindowOpen(new Date("T00:00:00"))).toBe(false);
  });
});
