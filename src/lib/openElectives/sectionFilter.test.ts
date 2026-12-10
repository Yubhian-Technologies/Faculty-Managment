import { describe, expect, it } from "vitest";
import { inSection, sectionKey, sectionOptions } from "./sectionFilter";

const rows = [
  { department: "CSE", section: "B" }, { department: "CSE", section: "A" }, { department: "CSE", section: "A" },
  { department: "ECE", section: "A" }, { department: "ECE", section: "" },
];

describe("section filter", () => {
  it("lists each department + section once, with the department when several are present", () => {
    expect(sectionOptions(rows).map((o) => o.label)).toEqual(["CSE - Section A", "CSE - Section B", "ECE - No Section", "ECE - Section A"]);
  });
  it("shows just the section for a single department", () => {
    expect(sectionOptions(rows.filter((r) => r.department === "CSE")).map((o) => o.label)).toEqual(["Section A", "Section B"]);
  });
  it("keeps everything when nothing is picked and one section otherwise", () => {
    expect(inSection(rows, "")).toHaveLength(5);
    expect(inSection(rows, sectionKey({ department: "CSE", section: "A" }))).toHaveLength(2);
  });
});
