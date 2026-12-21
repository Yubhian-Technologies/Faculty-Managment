import { describe, expect, it } from "vitest";
import { groupSections, sectionMatcher } from "./sectionPivot";
import type { SectionRow } from "./types";

const DEPTS: [string, string, string[]][] = [
  ["CSE", "Computer Science and Engineering", ["CSE-A", "CSE-B"]],
  ["CSM", "CSE[Artificial Intelligence & Machine Learning]", ["CSM-A"]],
  ["CS", "CSE [Cyber Security]", ["CS-A"]],
  ["CAD", "CSE[Artificial Intelligence & Data Science]", ["CAD-A", "CAD-B"]],
  ["CE", "Civil Engineering", ["CE-A"]],
];
const rows: SectionRow[] = DEPTS.flatMap(([code, name, sections]) =>
  [1, 2].flatMap((year) =>
    sections.map((s) => {
      // CAD's first year is named differently in the records.
      const label = code === "CAD" && year === 1 ? s.replace("CAD", "CSD") : s;
      return {
        program: "btech", programLabel: "Bachelor of Technology", branch: code.toLowerCase(), branchLabel: name, branchCode: code,
        year, section: label.toLowerCase(), sectionLabel: label, count: 10,
      };
    })
  )
);

const find = (q: string) => rows.filter(sectionMatcher(rows, q));
const depts = (q: string) => [...new Set(find(q).map((r) => r.branchCode))];
const sections = (q: string) => find(q).map((r) => `${r.year}:${r.sectionLabel}`);

describe("section search", () => {
  it("matches a department code exactly, not every name containing it", () => {
    expect(depts("CSE")).toEqual(["CSE"]);
    expect(depts(" cs ")).toEqual(["CS"]);
    expect(depts("csm")).toEqual(["CSM"]);
    expect(depts("ce")).toEqual(["CE"]);
  });

  it("finds departments by the words of their name", () => {
    expect(depts("cyber")).toEqual(["CS"]);
    expect(depts("data science")).toEqual(["CAD"]);
    expect(depts("artificial")).toEqual(["CSM", "CAD"]);
    expect(depts("civ")).toEqual(["CE"]);
  });

  it("narrows by year, alone or with a department", () => {
    expect(find("II year").every((r) => r.year === 2)).toBe(true);
    expect(find("2nd year")).toEqual(find("II year"));
    expect(find("year 2")).toEqual(find("II year"));
    expect(sections("cse ii")).toEqual(["2:CSE-A", "2:CSE-B"]);
    expect(sections("CSE I year")).toEqual(["1:CSE-A", "1:CSE-B"]);
  });

  it("narrows by section letter or stored section name", () => {
    expect(sections("cse a")).toEqual(["1:CSE-A", "2:CSE-A"]);
    expect(sections("CSE-B")).toEqual(["1:CSE-B", "2:CSE-B"]);
    expect(sections("cad a")).toEqual(["1:CSD-A", "2:CAD-A"]);
    expect(sections("CSD-A")).toEqual(["1:CSD-A"]);
    expect(sections("cse section b")).toEqual(["1:CSE-B", "2:CSE-B"]);
  });

  it("shows nothing for something that isn't there", () => {
    expect(find("xyz")).toEqual([]);
    expect(groupSections(rows, { match: sectionMatcher(rows, "xyz") })).toEqual([]);
  });

  it("keeps a department's table and column names when the search narrows it", () => {
    const [course] = groupSections(rows, { match: sectionMatcher(rows, "cse b") });
    expect(course.single).toEqual([]);
    expect(course.multi.map((d) => [d.name, d.columns.map((c) => c.label), d.total])).toEqual([["CSE", ["B"], 20]]);
  });

  it("groups single-section departments together even when some students have no section", () => {
    const mixed: SectionRow[] = [
      { program: "btech", programLabel: "B.Tech", branch: "ce", branchLabel: "Civil Engineering", branchCode: "CE", year: 1, section: "a", sectionLabel: "A", count: 66 },
      { program: "btech", programLabel: "B.Tech", branch: "ce", branchLabel: "Civil Engineering", branchCode: "CE", year: 2, section: "", sectionLabel: "No section", count: 1 },
      { program: "btech", programLabel: "B.Tech", branch: "eee", branchLabel: "EEE", branchCode: "EEE", year: 1, section: "a", sectionLabel: "A", count: 64 },
      { program: "btech", programLabel: "B.Tech", branch: "me", branchLabel: "Mechanical Engineering", branchCode: "ME", year: 1, section: "a", sectionLabel: "A", count: 66 },
      { program: "btech", programLabel: "B.Tech", branch: "me", branchLabel: "Mechanical Engineering", branchCode: "ME", year: 2, section: "", sectionLabel: "No section", count: 1 },
    ];
    const [course] = groupSections(mixed);
    expect(course.multi).toEqual([]);
    expect(course.single.map((d) => d.name)).toEqual(["CE", "EEE", "ME"]);
  });

  it("classifies single vs multi based on sections mapped to the department even if one section has 0 students", () => {
    const mapped: SectionRow[] = [
      { program: "btech", programLabel: "B.Tech", branch: "ce", branchLabel: "Civil Engineering", branchCode: "CE", year: 1, section: "a", sectionLabel: "A", count: 60 },
      { program: "btech", programLabel: "B.Tech", branch: "ce", branchLabel: "Civil Engineering", branchCode: "CE", year: 1, section: "b", sectionLabel: "B", count: 0 },
      { program: "btech", programLabel: "B.Tech", branch: "eee", branchLabel: "EEE", branchCode: "EEE", year: 1, section: "a", sectionLabel: "A", count: 64 },
    ];
    const [course] = groupSections(mapped);
    expect(course.multi.map((d) => d.name)).toEqual(["CE"]);
    expect(course.single.map((d) => d.name)).toEqual(["EEE"]);
  });
});
