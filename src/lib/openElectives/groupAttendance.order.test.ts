import { describe, expect, it } from "vitest";
import { bySectionThenGiven } from "./groupAttendance";

describe("elective list order", () => {
  it("lists section by section, keeping the Regd. No order inside each", () => {
    const s = (rollNumber: string, sectionName: string) => ({ id: rollNumber, rollNumber, name: rollNumber, sectionId: sectionName, sectionName });
    expect(bySectionThenGiven([s("05C9", "CSE-C"), s("05D8", "CSE-D"), s("25-01", "CSE-A"), s("05O0", "CSE-A")]).map((x) => x.rollNumber))
      .toEqual(["25-01", "05O0", "05C9", "05D8"]);
  });
});
