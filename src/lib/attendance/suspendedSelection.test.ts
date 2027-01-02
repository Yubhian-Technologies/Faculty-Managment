import { describe, expect, it } from "vitest";
import { countModes, groupByDepartment, groupModeOf, setModes } from "./suspendedSelection";

describe("class work suspended selection", () => {
  it("sets a department without touching anyone else", () => {
    const picks = setModes({ z: "MAY" }, ["a", "b"], "MUST");
    expect(picks).toEqual({ z: "MAY", a: "MUST", b: "MUST" });
    expect(setModes(picks, ["a", "b"], null)).toEqual({ z: "MAY" });
  });

  it("tells a shared rule from a mixed or empty group", () => {
    expect(groupModeOf({ a: "MUST", b: "MUST" }, ["a", "b"])).toBe("MUST");
    expect(groupModeOf({ a: "MUST" }, ["a", "b"])).toBe("MIXED");
    expect(groupModeOf({}, ["a", "b"])).toBeNull();
    expect(countModes({ a: "MUST", b: "MAY" }, ["a", "b", "c"])).toEqual({ must: 1, may: 1, none: 1 });
  });

  it("groups by department, no department last", () => {
    const groups = groupByDepartment([{ department: "" }, { department: "ECE" }, { department: "CSE" }]);
    expect(groups.map((g) => g.department)).toEqual(["CSE", "ECE", "No Department"]);
  });
});
