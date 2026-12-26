import { describe, expect, it } from "vitest";
import { cleanUnitsCovered, unitsLabel } from "./unitsCovered";

describe("cleanUnitsCovered", () => {
  it("treats a missing value as not sent, so an old client or queued item is never refused", () => {
    expect(cleanUnitsCovered(undefined)).toEqual({});
    expect(cleanUnitsCovered(null)).toEqual({});
  });
  it("keeps units once, in order, with their titles", () => {
    expect(cleanUnitsCovered([{ no: 3, title: " Trusses " }, { no: 1, title: "Beams" }, { no: 3, title: "x" }]).value)
      .toEqual([{ no: 1, title: "Beams" }, { no: 3, title: "Trusses" }]);
  });
  it("refuses anything that is not a list of unit numbers", () => {
    expect(cleanUnitsCovered("Unit 1").error).toBeTruthy();
    expect(cleanUnitsCovered([{ no: 0, title: "" }]).error).toBeTruthy();
    expect(cleanUnitsCovered(Array.from({ length: 11 }, (_, i) => ({ no: i + 1, title: "" }))).error).toBeTruthy();
  });
  it("labels the units", () => expect(unitsLabel([{ no: 1, title: "" }, { no: 2, title: "" }])).toBe("Unit 1, Unit 2"));
});
