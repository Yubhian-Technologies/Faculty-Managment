import { describe, expect, it } from "vitest";
import { weeklyPeriodCount } from "./weeklyPeriodCount";

describe("weeklyPeriodCount", () => {
  it("counts each period of a double hour, a shared period once, and not the periods covered for others", () => {
    const slot = (id: string, day: string, periodNumber: number) => ({ id, day, periodNumber });
    expect(weeklyPeriodCount([slot("a", "THU", 5), slot("b", "THU", 6), slot("c", "THU", 6), slot("substitute_x", "FRI", 1)])).toBe(2);
  });
});
