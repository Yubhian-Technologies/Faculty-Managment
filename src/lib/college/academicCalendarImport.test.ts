import { describe, expect, it } from "vitest";
import { kindOfDescription, parseCalendarSheet, readCalendarDate, readSemesterCell } from "./academicCalendarImport";

const sheet = (...rows: string[][]) => [["Semester", "Description", "From", "To"], ...rows];

describe("reading a calendar sheet", () => {
  it("reads dates in the ways people write them", () => {
    expect(readCalendarDate("08/08/2026")).toBe("2026-08-08");
    expect(readCalendarDate("8-8-2026")).toBe("2026-08-08");
    expect(readCalendarDate("2026-08-08")).toBe("2026-08-08");
    expect(readCalendarDate("31/02/2026")).toBeNull();
    expect(readCalendarDate("next week")).toBeNull();
  });

  it("names the semester by position or by the college's number", () => {
    expect(readSemesterCell("1", 1)).toBe(1);
    expect(readSemesterCell("II", 1)).toBe(2);
    expect(readSemesterCell("1", 2)).toBe(3);
    expect(readSemesterCell("Semester 4", 2)).toBe(4);
    expect(readSemesterCell("5", 2)).toBeNull();
  });

  it("guesses the kind of a line from its wording", () => {
    expect(kindOfDescription("I Mid Examinations")).toBe("MID_EXAM");
    expect(kindOfDescription("Preparation & Practical Examinations")).toBe("PREP_PRACTICAL");
    expect(kindOfDescription("End Examinations")).toBe("END_EXAM");
    expect(kindOfDescription("Dasara Holidays")).toBe("HOLIDAYS");
    expect(kindOfDescription("II Unit of Instructions (Continued...)")).toBe("INSTRUCTION");
    expect(kindOfDescription("Commencement of II Semester Class Work")).toBe("COMMENCEMENT");
    expect(kindOfDescription("Community Service Project")).toBe("PROJECT");
    expect(kindOfDescription("Orientation")).toBe("OTHER");
  });

  it("groups rows by semester, keeps order, allows a single-day line", () => {
    const r = parseCalendarSheet(sheet(
      ["1", "I Unit of Instructions", "24/08/2026", "17/10/2026"],
      ["I", "I Mid Examinations", "19/10/2026", "24/10/2026"],
      ["2", "Commencement of II Semester Class Work", "08/02/2027", ""],
    ), null, 1, "2026-27");
    expect(r.problems).toEqual([]);
    expect(r.semesters.map((s) => [s.semester, s.rows.length])).toEqual([[1, 2], [2, 1]]);
    expect(r.semesters[0].rows[1]).toMatchObject({ kind: "MID_EXAM", from: "2026-10-19", to: "2026-10-24" });
    expect(r.semesters[1].rows[0]).toMatchObject({ kind: "COMMENCEMENT", from: "2027-02-08", to: "" });
  });

  it("finds the header below a title and reports the sheet's own row numbers", () => {
    const table = [["VISHNU ACADEMIC CALENDAR"], [""], ...sheet(["9", "Bad", "01/01/2026", ""])];
    const r = parseCalendarSheet(table, [1, 2, 3, 4], 1, "2026-27");
    expect(r.semesters).toEqual([]);
    expect(r.problems[0]).toMatchObject({ rowNumber: 4 });
    expect(r.problems[0].message).toMatch(/Semester "9"/);
  });

  it("reports every bad row instead of guessing", () => {
    const r = parseCalendarSheet(sheet(
      ["1", "A", "10/10/2026", "01/10/2026"],
      ["1", "B", "soon", ""],
      ["1", "", "01/09/2026", ""],
      ["1", "C", "01/01/2030", ""],
      ["1", "D", "", "01/10/2026"],
    ), null, 1, "2026-27");
    expect(r.problems.map((p) => p.rowNumber)).toEqual([2, 3, 4, 5, 6]);
    expect(r.problems.map((p) => p.message)).toEqual([
      "To is before From.", expect.stringMatching(/not a date/), "Description is missing.", expect.stringMatching(/outside academic year/), "To is given but From is empty.",
    ]);
  });

  it("needs the Semester and Description columns", () => {
    expect(parseCalendarSheet([["Name", "Date"], ["a", "b"]], null, 1, "2026-27").problems[0].message).toMatch(/needs the columns/);
  });
});
