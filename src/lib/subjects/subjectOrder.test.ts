import { describe, expect, it } from "vitest";
import { groupSubjectRows } from "./subjectOrder";

describe("subject order", () => {
  it("heads Theory, Practical and Co-Curricular, each A-Z by name", () => {
    const rows = [
      { name: "Surveying", type: "THEORY" },
      { name: "library", type: "THEORY", isNonTeachingLoad: true },
      { name: "Strength of Materials Lab" },
      { name: "environmental Science", type: "THEORY" },
      { name: "Counselling", type: "NON_TEACHING" },
      { name: "Surveying Lab", type: "PRACTICAL" },
    ];
    expect(groupSubjectRows(rows, (r) => r).map((g) => [g.label, g.rows.map((r) => r.name)])).toEqual([
      ["Theory", ["environmental Science", "Surveying"]],
      ["Practical", ["Strength of Materials Lab", "Surveying Lab"]],
      ["Co-Curricular", ["Counselling", "library"]],
    ]);
  });
});
