import { describe, expect, it } from "vitest";
import { cleanEntries, cleanSections, consolidatedSections, DEFAULT_SECTIONS, departmentSections, isReportMonth } from "./rules";

describe("monthly report rules", () => {
  it("accepts past and current months only", () => {
    expect(isReportMonth("2026-11", "2026-12")).toBe(true);
    expect(isReportMonth("2026-12", "2026-12")).toBe(true);
    expect(isReportMonth("2027-01", "2026-12")).toBe(false);
    expect(isReportMonth("2026-13", "2026-12")).toBe(false);
  });

  it("keeps a removed section as inactive and gives new ones unique ids", () => {
    const stored = DEFAULT_SECTIONS.slice(0, 2);
    const out = cleanSections([{ id: "examinations", title: "Examinations" }, { title: "Examinations" }], stored);
    if (typeof out === "string") throw new Error(out);
    expect(out.map((s) => [s.id, s.active])).toEqual([["examinations", true], ["examinations-2", true], ["well-being", false]]);
    expect(cleanSections([{ title: " " }], stored)).toMatch(/title/);
  });

  it("drops blank points and unknown sections", () => {
    const out = cleanEntries({ examinations: ["  A ", "", 3], nope: ["x"] }, DEFAULT_SECTIONS);
    expect(out).toEqual({ examinations: ["A"] });
    expect(cleanEntries({ examinations: ["x".repeat(3000)] }, DEFAULT_SECTIONS)).toMatch(/within/);
  });

  it("prints only sections with points", () => {
    const sections = DEFAULT_SECTIONS.slice(0, 3);
    expect(departmentSections(sections, { entries: { "well-being": ["W"] } }).map((s) => s.title)).toEqual(["Well-being Activities"]);
    const all = consolidatedSections(sections, [
      { departmentName: "CSE", entries: { examinations: ["E1"] } },
      { departmentName: "ECE", entries: { examinations: ["E2"], publications: ["P"] } },
    ]);
    expect(all.map((s) => [s.title, s.groups.map((g) => g.department)])).toEqual([["Examinations", ["CSE", "ECE"]], ["Publications", ["ECE"]]]);
  });
});
