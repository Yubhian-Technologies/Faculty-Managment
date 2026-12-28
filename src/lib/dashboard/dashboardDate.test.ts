import { describe, expect, it } from "vitest";
import { earliestDashboardDay, pastDashboardDay, shiftDay } from "./dashboardDate";

const TODAY = "2026-12-27";

describe("the dashboard's day", () => {
  it("a past day inside the window is kept", () => {
    expect(pastDashboardDay("2026-12-24", TODAY)).toBe("2026-12-24");
    expect(pastDashboardDay(earliestDashboardDay(TODAY), TODAY)).toBe(earliestDashboardDay(TODAY));
  });

  it("today, a later day, nothing, a bad value or one too far back is today (null)", () => {
    for (const v of [TODAY, "2026-12-28", "", null, undefined, "24/12/2026", "2026-02-30", shiftDay(earliestDashboardDay(TODAY), -1)]) {
      expect(pastDashboardDay(v, TODAY)).toBeNull();
    }
  });

  it("shifts across months and years", () => {
    expect(shiftDay("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDay("2026-02-28", 1)).toBe("2026-03-01");
  });
});
