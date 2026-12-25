import { describe, expect, it } from "vitest";
import { isStatusCollege, statusCollegeTag } from "./collegeFilter";

describe("statusCollegeTag", () => {
  it("matches VIT and VWU by short name or full name", () => {
    expect(statusCollegeTag("VIT", "a1")).toBe("VIT");
    expect(statusCollegeTag("Vishnu Institute of Technology", "a1")).toBe("VIT");
    expect(statusCollegeTag("VWU", "a2")).toBe("VWU");
    expect(statusCollegeTag("Vishnu Women's University", "a2")).toBe("VWU");
    expect(statusCollegeTag("Some College", "vwu-main")).toBe("VWU");
  });
  it("leaves every other college out", () => {
    expect(isStatusCollege("Shri Vishnu Engineering College", "x1")).toBe(false);
    expect(isStatusCollege("Demo College", "demo")).toBe(false);
    expect(isStatusCollege(undefined, "abc")).toBe(false);
    expect(isStatusCollege("Activity Hall", "ACTIVIT")).toBe(false);
  });
});
