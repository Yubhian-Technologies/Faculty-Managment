import { describe, expect, it } from "vitest";
import { kindOfDescription, parseCalendarBlocks, parseCalendarSheet, parseCalendarWorkbook, readCalendarDate, readSemesterCell } from "./academicCalendarImport";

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
      ["1", "D", "", ""],
    ), null, 1, "2026-27");
    expect(r.problems.map((p) => p.rowNumber)).toEqual([2, 3, 4, 5, 6]);
    expect(r.problems.map((p) => p.message)).toEqual([
      "To is before From.", expect.stringMatching(/not a date/), "Description is missing.", expect.stringMatching(/outside the academic year/), "The line has no date.",
    ]);
  });

  it("needs the Semester and Description columns", () => {
    expect(parseCalendarSheet([["Name", "Date"], ["a", "b"]], null, 1, "2026-27").problems[0].message).toMatch(/needs the columns/);
  });
});

describe("the university's own sheet", () => {
  const flat = [
    ["Semester", "Description", "From", "To", "Duration (Weeks)"],
    ["I Semester", "Commencement of Class Work", "", "2026-08-24", ""],
    ["I Semester", "Induction Program", "2026-08-24", "2026-08-29", "1W"],
    ["I Semester", "End Examinations", "46412", "46424", "2W"],
    ["II Semester", "Commencement of Class Work", "", "46426", ""],
    ["II Semester", "I Unit of Instructions", "08/02/2027", "03/04/2027", "8W"],
  ];

  it("reads 'I Semester' wording, a date in To alone as a single day, and Excel day numbers", () => {
    expect(readSemesterCell("I Semester", 1)).toBe(1);
    expect(readSemesterCell("II Semester", 1)).toBe(2);
    expect(readSemesterCell("Semester 2", 2)).toBe(4);
    expect(readSemesterCell("1st Sem", 2)).toBe(3);
    expect(readCalendarDate("46258")).toBe("2026-08-24");
    const r = parseCalendarSheet(flat, null, 1, "2026-27");
    expect(r.problems).toEqual([]);
    expect(r.semesters[0].rows[0]).toEqual({ kind: "COMMENCEMENT", description: "Commencement of Class Work", from: "2026-08-24", to: "" });
    expect(r.semesters[0].rows[2]).toMatchObject({ kind: "END_EXAM", from: "2027-01-25", to: "2027-02-06" });
    expect(r.semesters[1].rows.map((x) => x.from)).toEqual(["2027-02-08", "2027-02-08"]);
  });

  it("finds the right sheet of a workbook whose first sheet is the printed layout", () => {
    const printed = [
      ["VISHNU WOMEN'S UNIVERSITY"], ["I B.TECH. ACADEMIC CALENDAR (2026-27)"], [""],
      ["I B.Tech. I Semester (2026 Admitted Batch)"],
      ["Description", "From", "To", "Duration (Weeks)"],
      ["Commencement of Class Work", "", "2026-08-24", ""],
      ["I Unit of Instructions", "2026-08-26", "2026-10-12", "7W"],
      [""],
      ["I B.Tech. II Semester (2026 Admitted Batch)"],
      ["Description", "From", "To", "Duration (Weeks)"],
      ["I Unit of Instructions", "2027-02-08", "2027-04-03", "8W"],
      ["Note: the examination schedule will be given by the Controller of Examinations."],
    ];
    const blocks = parseCalendarBlocks(printed, null, 1, "2026-27");
    expect(blocks.problems).toEqual([]);
    expect(blocks.semesters.map((s) => [s.semester, s.rows.length])).toEqual([[1, 2], [2, 1]]);
    const both = parseCalendarWorkbook([{ name: "Academic Calendar", rows: printed }, { name: "All Activities", rows: flat }], 1, "2026-27");
    expect(both.sheet).toBe("All Activities");
    expect(both.semesters.map((s) => s.rows.length)).toEqual([3, 2]);
    // only the printed layout in the workbook: it is read as such
    expect(parseCalendarWorkbook([{ name: "Academic Calendar", rows: printed }], 1, "2026-27").sheet).toBe("Academic Calendar");
  });

  it("says so when no sheet is a calendar", () => {
    expect(parseCalendarWorkbook([{ name: "x", rows: [["a", "b"], ["c", "d"]] }], 1, "2026-27").problems[0].message).toMatch(/needs the columns/);
  });
});
