import { describe, expect, it } from "vitest";
import { onlyEnrolled } from "./rosterFilter";

const roster = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("onlyEnrolled", () => {
  it("keeps only enrolled students of an elective", () => {
    expect(onlyEnrolled(roster, new Set(["a", "c", "z"]))).toEqual([{ id: "a" }, { id: "c" }]);
  });
  it("an enrolled set of nobody gives an empty class", () => {
    expect(onlyEnrolled(roster, new Set())).toEqual([]);
  });
  it("a subject outside any group (null) keeps the whole section", () => {
    expect(onlyEnrolled(roster, null)).toEqual(roster);
  });
});
