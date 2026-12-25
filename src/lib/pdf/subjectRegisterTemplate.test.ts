import { describe, expect, it } from "vitest";
import { buildBook } from "@/lib/studentAttendance/subjectRegisterBook";
import { registerBookDocument, registerBookPages, type RegisterBookInput } from "./subjectRegisterTemplate";

const columns = Array.from({ length: 25 }, (_, k) => ({ date: `2026-12-${String(k + 1).padStart(2, "0")}`, periodNumber: (k % 6) + 1 }));
const students = Array.from({ length: 35 }, (_, k) => ({
  id: `s${k}`, rollNumber: `26XX1A05${String(k + 1).padStart(2, "0")}`, name: k === 0 ? "A <b>&</b> B" : `Student ${k + 1}`,
  cells: columns.map((_, j) => (k === 1 && j === 0 ? "A" : k === 2 && j === 1 ? "OD" : k === 34 && j < 2 ? "-" : "1")),
}));

const input = (over: Partial<RegisterBookInput> = {}): RegisterBookInput => ({
  college: { name: "Test College", address: "Main Road", logoSrc: "https://example.test/logo.png" },
  subject: { name: "Data Structures", code: "23CS201" },
  classLabel: "II B.Tech. CSE - A", semesterLabel: "II Year · I Semester", academicYear: "2026-27", facultyName: "Faculty One",
  dates: "01/12/2026 – 25/12/2026", generatedAt: "25/12/2026, 10:30 AM",
  book: buildBook(columns, students),
  assessment: { components: [{ id: "d2d", name: "Day to Day Work", maxMarks: 15 }, { id: "lab", name: "Lab Internal Exam", maxMarks: 15 }], marks: { s0: { d2d: 14, lab: 12 } } },
  ...over,
});

describe("subject register sheets", () => {
  const pages = registerBookPages(input());

  it("splits 25 classes x 35 students into 2 x 2 attendance sheets, then the Assessment sheets", () => {
    // classes 1-20 (students 1-30, 31-35), classes 21-25 (same), assessment (students 1-30, 31-35)
    expect(pages).toHaveLength(6);
    expect(pages.slice(0, 4).every((p) => p.includes(">ATTENDANCE<"))).toBe(true);
    expect(pages.slice(4).every((p) => p.includes(">ASSESSMENT<"))).toBe(true);
    expect(pages[0]).toContain("Page 1 of 6");
    expect(pages[5]).toContain("Page 6 of 6");
  });

  it("heads each class with its date and period, and marks P / A / OD / –", () => {
    expect(pages[0]).toContain("<div>01/12</div><div class=\"sub\">P1</div>");
    expect(pages[0]).toContain('class="c mA">A<');
    expect(pages[0]).toContain('class="c mOD">OD<');
    expect(pages[1]).toContain('class="c mX">–<');
    expect(pages[0]).not.toMatch(/>1<\/td><td class="c ">/); // no running counts
  });

  it("continues the numbering on the next sheet of students and repeats the students for the next classes", () => {
    expect(pages[1]).toContain('<td class="c">31</td>');
    expect(pages[2]).toContain('<td class="c">1</td><td>26XX1A0501</td>');
    expect(pages[2]).toContain("<div>21/12</div>");
  });

  it("prints the column counts once (under the last students) and empty Faculty / HOD rows on every sheet", () => {
    expect(pages[0]).not.toContain("No. of Abs.");
    expect(pages[1]).toContain("No. of Abs.");
    expect(pages[1]).toContain('<span class="mA">1</span>');
    for (const p of pages.slice(0, 4)) {
      expect(p).toContain("Initials · Faculty");
      expect(p).toContain("Initials · HOD");
    }
    const facultyRow = pages[0].split("Initials · Faculty</th>")[1].split("</tr>")[0];
    expect(facultyRow.replace(/<td class="c"><\/td>|<td><\/td>/g, "")).toBe("");
  });

  it("keeps the last sheet's spare class columns ruled and blank, at the same width", () => {
    // classes 21-25 on a 20-class sheet: 15 blank columns, in the header and on every row
    expect(pages[2].match(/<th style="width:3\.000%"><\/th>/g)).toHaveLength(15);
    const row = pages[2].split("<tbody>")[1].split("</tr>")[0];
    expect(row.match(/<td><\/td>/g)).toHaveLength(15);
  });

  it("fills the Assessment sheet: % attendance, the Exam Cell's components with their maxima, Total and a blank Grade", () => {
    expect(pages[4]).toContain("Day to Day Work (15)");
    expect(pages[4]).toContain("Lab Internal Exam (15)");
    expect(pages[4]).toContain("Total (30)");
    expect(pages[4]).toContain('<td class="c">14</td><td class="c">12</td><td class="c" style="font-weight:600">26</td><td></td>');
    expect(pages[4]).not.toContain("Principal");
    expect(pages[5]).toContain("Principal");
  });

  it("leaves one Internal Marks column to fill by hand when the Exam Cell set none", () => {
    const p = registerBookPages(input({ assessment: null }));
    expect(p[4]).toContain("Internal Marks");
    expect(p[4]).toContain(">Total<");
  });

  it("escapes names and puts the college logo in the header", () => {
    expect(pages[0]).toContain("A &lt;b&gt;&amp;&lt;/b&gt; B");
    expect(pages[0]).toContain('<img src="https://example.test/logo.png"');
    expect(registerBookDocument("R", pages)).toContain("@page{size:A4 landscape");
  });

  it("still prints a sheet for a subject with no classes in the dates", () => {
    const p = registerBookPages(input({ book: buildBook([], []) }));
    expect(p).toHaveLength(2);
  });
});
