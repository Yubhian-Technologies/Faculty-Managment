import { describe, expect, it } from "vitest";
import {
  assessmentRows, bfText, bookMark, buildBook, chunks, dayMonth, isShort, nameLines, onlyAbsentees, periodLabel, rowSheets, wholePercent,
} from "./subjectRegisterBook";

const cols = [
  { date: "2026-12-01", periodNumber: 2 },
  { date: "2026-12-02", periodNumber: 4 },
  { date: "2026-12-03", periodNumber: 1 },
  { date: "2026-12-05", periodNumber: null },
];

const students = [
  { id: "a", rollNumber: "26XX1A0501", name: "Aarav", cells: ["1", "2", "3", "4"] },
  { id: "b", rollNumber: "26XX1A0502", name: "Bhavana", cells: ["A", "1", "OD", "A"] },
  { id: "c", rollNumber: "26XX1A0503", name: "Charan", cells: ["-", "-", "1", "A"] }, // joined on 03/12
];

describe("subject register book", () => {
  it("turns the running count into P and keeps A, OD and -", () => {
    expect(["1", "12", "A", "OD", "-"].map(bookMark)).toEqual(["P", "P", "A", "OD", "-"]);
  });

  it("labels each class by date and period (P1, P2 ...)", () => {
    expect(dayMonth("2026-12-07")).toBe("07/12");
    expect(periodLabel(2)).toBe("P2");
    expect(periodLabel(null)).toBe("-");
  });

  it("counts held = on the class's list and attended = Present or On Duty", () => {
    const book = buildBook(cols, students);
    expect(book.rows.map((r) => r.marks)).toEqual([
      ["P", "P", "P", "P"],
      ["A", "P", "OD", "A"],
      ["-", "-", "P", "A"],
    ]);
    expect(book.rows.map((r) => [r.held, r.attended])).toEqual([[4, 4], [4, 2], [2, 1]]);
    expect(book.rows.map((r) => r.percent)).toEqual([100, 50, 50]);
  });

  it("counts the absentees and the present (On Duty included) under every column", () => {
    const book = buildBook(cols, students);
    expect(book.absentByColumn).toEqual([1, 0, 0, 2]);
    expect(book.presentByColumn).toEqual([1, 2, 3, 1]);
  });

  it("gives a student with no class held no percentage", () => {
    const book = buildBook(cols, [{ id: "d", rollNumber: "", name: "Dev", cells: ["-", "-", "-", "-"] }]);
    expect(book.rows[0].percent).toBeNull();
    expect(wholePercent(null)).toBe("-");
  });

  it("prints whole percentages without rounding up, and marks below 75 as short", () => {
    expect(wholePercent(74.6)).toBe("74%");
    expect(wholePercent(100)).toBe("100%");
    expect(wholePercent(200 / 3)).toBe("66%");
    expect(isShort(74.99)).toBe(true);
    expect(isShort(75)).toBe(false);
    expect(isShort(null)).toBe(false);
  });

  it("splits the columns and the students into pages", () => {
    expect(chunks(45, 20)).toEqual([[0, 20], [20, 40], [40, 45]]);
    expect(chunks(20, 20)).toEqual([[0, 20]]);
    expect(chunks(0, 20)).toEqual([[0, 0]]);
  });

  it("lets a long name take 2 lines, so a sheet of long names holds fewer students", () => {
    expect(nameLines("BOLLEPALLI SAI RAJU")).toBe(1);
    expect(nameLines("BELLAMKONDA V V NAGA SAI DEVI CHARAN")).toBe(2); // 36 characters: 2 lines in the narrower column
    expect(nameLines("VERY LONG SAMPLE STUDENT NAME FOR WRAPPING TEST")).toBe(2);
    expect(nameLines("")).toBe(1);
    const short = Array.from({ length: 35 }, () => "SHORT NAME");
    expect(rowSheets(short, 30)).toEqual([[0, 30], [30, 35]]);
    const long = Array.from({ length: 20 }, () => "VERY LONG SAMPLE STUDENT NAME FOR WRAPPING TEST");
    expect(rowSheets(long, 30)).toEqual([[0, 15], [15, 20]]);
    expect(rowSheets([], 30)).toEqual([[0, 0]]);
  });

  it("keeps only the students absent at least once, without changing the column counts", () => {
    const book = buildBook(cols, students);
    const only = onlyAbsentees(book);
    expect(only.rows.map((r) => r.id)).toEqual(["b", "c"]);
    expect(only.absentByColumn).toEqual(book.absentByColumn);
  });

  it("fills the Assessment page's columns and total per student, blank where nothing is entered", () => {
    const book = buildBook(cols, students);
    const rows = assessmentRows(book, {
      kind: "LAB",
      groups: [
        { label: null, columns: [{ id: "d2d", name: "Day to Day Evaluation", maxMarks: 15, values: { a: 14, b: 9 } }] },
        { label: "MID-I", columns: [{ id: "m1", name: "Mid 1", maxMarks: 15, values: { a: 12.5, b: "AB" } }] },
      ],
      total: { name: "Total Marks", maxMarks: 30, formula: "", values: { a: 26.5, b: 9 } },
      external: null,
    });
    expect(rows.map((r) => [r.cells, r.total])).toEqual([[[14, 12.5], 26.5], [[9, "AB"], 9], [[null, null], null]]);
    expect(rows[1]).toMatchObject({ held: 4, attended: 2, percent: 50 });
    expect(assessmentRows(book, null).every((r) => r.cells.length === 0 && r.total === null)).toBe(true);
  });

  it("adds brought-forward totals (the college's Excel) into held / attended / %, kept apart for the B/F column", () => {
    const withBf = students.map((st, k) => (k === 0 ? { ...st, bf: { held: 27, attended: 24 } } : st));
    const book = buildBook(cols, withBf);
    expect(book.hasBf).toBe(true);
    const plain = buildBook(cols, students).rows[0];
    expect(book.rows[0]).toMatchObject({ bf: { held: 27, attended: 24 }, held: plain.held + 27, attended: plain.attended + 24 });
    expect(book.rows[0].percent).toBeCloseTo(((plain.attended + 24) * 100) / (plain.held + 27));
    expect(book.rows[1].bf).toBeUndefined();
    expect(book.absentByColumn).toEqual(buildBook(cols, students).absentByColumn); // the dated columns are unchanged
    expect(buildBook(cols, students).hasBf).toBe(false);
    expect(buildBook(cols, [{ ...students[0], bf: { held: 0, attended: 0 } }]).hasBf).toBe(false);
    expect(bfText({ held: 27, attended: 24 })).toBe("24/27");
    expect(bfText(undefined)).toBe("-");
  });
});
