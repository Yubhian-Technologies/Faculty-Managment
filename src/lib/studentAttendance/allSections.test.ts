import { describe, expect, it } from "vitest";
import { mergeRange, mergeRegister } from "./allSections";

describe("All Sections report", () => {
  it("puts one subject's students of every section in one table", () => {
    const part = (section: string, assignmentId: string, id: string, attend: number) => ({
      section,
      data: {
        subjects: [{ assignmentId, subjectId: "nlp", subjectName: "NLP" }],
        students: [{ id, rollNumber: id, name: id, bySubject: { [assignmentId]: { held: 10, attend, percent: attend * 10 } } }],
      },
    });
    const out = mergeRange([part("CSE-A", "a1", "s1", 8), part("CSE-B", "a2", "s2", 5)]);
    expect(out.subjects).toEqual([{ assignmentId: "nlp", subjectId: "nlp", subjectName: "NLP" }]);
    expect(out.students.map((s) => [s.section, s.id, s.bySubject.nlp.attend, s.bySubject.nlp.percent])).toEqual([["CSE-A", "s1", 8, 80], ["CSE-B", "s2", 5, 50]]);
  });

  it("adds up two assignments of one subject in a section", () => {
    const out = mergeRange([{
      section: "A",
      data: {
        subjects: [{ assignmentId: "t", subjectId: "x", subjectName: "X" }, { assignmentId: "l", subjectId: "x", subjectName: "X" }],
        students: [{ id: "s", rollNumber: "1", name: "n", bySubject: { t: { held: 3, attend: 3, percent: 100 }, l: { held: 1, attend: 0, percent: 0 } } }],
      },
    }]);
    expect(out.students[0].bySubject.x).toEqual({ held: 4, attend: 3, permission: 0, percent: 75 });
  });

  it("lines the register columns up by date and period, with '-' where a section had no class", () => {
    const part = (section: string, dates: [string, number][], id: string, cells: string[]) => ({
      section,
      data: { subjects: [{ assignmentId: section, subjectId: "nlp", subjectName: "NLP", classes: dates.length, columns: dates.map(([date, periodNumber]) => ({ date, periodNumber, hours: 1 })), students: [{ id, rollNumber: id, name: id, cells, attended: 1 }] }] },
    });
    const [table] = mergeRegister([
      part("CSE-A", [["2026-12-01", 2], ["2026-12-03", 1]], "s1", ["1", "A"]),
      part("CSE-B", [["2026-12-01", 2], ["2026-12-02", 10]], "s2", ["A", "1"]),
    ]).subjects;
    expect(table.columns.map((c) => `${c.date.slice(8)}/${c.periodNumber}`)).toEqual(["01/2", "02/10", "03/1"]);
    expect(table.students.map((s) => [s.section, s.cells])).toEqual([["CSE-A", ["1", "-", "A"]], ["CSE-B", ["A", "1", "-"]]]);
  });
});
