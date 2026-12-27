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

  it("puts all 25 classes on one sheet across; 35 students take 2 sheets, then the Assessment sheets", () => {
    // classes 1-25 (students 1-32, 33-35), assessment (students 1-32, 33-35)
    expect(pages).toHaveLength(4);
    expect(pages.slice(0, 2).every((p) => p.includes(">ATTENDANCE<"))).toBe(true);
    expect(pages.slice(2).every((p) => p.includes(">ASSESSMENT<"))).toBe(true);
    expect(pages[0]).toContain("<div>25</div><div>12</div>");
    expect(pages[0]).toContain("Page 1 of 4");
    expect(pages[3]).toContain("Page 4 of 4");
  });

  it("splits only past COLUMNS_PER_PAGE classes, and shrinks the marks as classes are added", () => {
    const many = Array.from({ length: 70 }, (_, k) => ({ date: `2026-${k < 31 ? "10" : k < 61 ? "11" : "12"}-${String((k % 30) + 1).padStart(2, "0")}`, periodNumber: 1 }));
    const book = buildBook(many, students.slice(0, 3).map((st) => ({ ...st, cells: many.map(() => "1") })));
    const p = registerBookPages(input({ book }));
    expect(p.filter((x) => x.includes(">ATTENDANCE<"))).toHaveLength(2); // 60 + 10
    expect(p[0]).toContain("--k:6.2px");
    expect(registerBookPages(input({ book: buildBook(columns.slice(0, 10), students.slice(0, 2)) }))[0]).toContain("--k:8.5px");
  });

  it("heads each class with its date and period, and marks P / A / circled P (official permission) / –", () => {
    // many classes: day over month over period
    expect(pages[0]).toContain('<div>01</div><div>12</div><div class="sub">P1</div>');
    expect(registerBookPages(input({ book: buildBook(columns.slice(0, 10), students) }))[0]).toContain('<div>01/12</div><div class="sub">P1</div>');
    expect(pages[0]).toContain('class="c k mA">A<');
    expect(pages[0]).toContain('class="c k mOD"><span class="pc">P</span><');
    expect(pages[0]).not.toContain(">OD<");
    expect(pages[1]).toContain('class="c k mX">–<');
    expect(pages[0]).not.toMatch(/>1<\/td><td class="c ">/); // no running counts
  });

  it("continues the numbering on the next sheet of students and repeats the students for the next classes", () => {
    expect(pages[1]).toContain('<td class="c">33</td>');
    expect(pages[1]).not.toContain('<td class="c">1</td><td>26XX1A0501</td>');
  });

  it("prints the column counts once (under the last students) and empty Faculty / HOD rows on every sheet", () => {
    expect(pages[0]).not.toContain("No. of Abs.");
    expect(pages[1]).toContain("No. of Abs.");
    expect(pages[1]).toContain('<span class="mA">1</span>');
    for (const p of pages.slice(0, 2)) {
      expect(p).toContain("Initials · Faculty");
      expect(p).toContain("Initials · HOD");
    }
    const facultyRow = pages[0].split("Initials · Faculty</th>")[1].split("</tr>")[0];
    expect(facultyRow.replace(/<td class="c"><\/td>|<td><\/td>/g, "")).toBe("");
  });

  it("keeps a short register's spare class columns ruled and blank, at the same width", () => {
    // 5 classes on a sheet of at least 20 slots: 15 blank columns, in the header and on every row
    const p = registerBookPages(input({ book: buildBook(columns.slice(0, 5), students) }));
    expect(p[0].match(/<th style="width:3\.275%"><\/th>/g)).toHaveLength(15);
    const row = p[0].split("<tbody>")[1].split("</tr>")[0];
    expect(row.match(/<td><\/td>/g)).toHaveLength(15);
  });

  it("fills the Assessment sheet: % attendance, the Exam Cell's components with their maxima, Total and a blank Grade", () => {
    expect(pages[2]).toContain("Day to Day Work (15)");
    expect(pages[2]).toContain("Lab Internal Exam (15)");
    expect(pages[2]).toContain("Total (30)");
    expect(pages[2]).toContain('<td class="c">14</td><td class="c">12</td><td class="c" style="font-weight:600">26</td><td></td>');
    expect(pages[2]).not.toContain("Principal");
    expect(pages[3]).toContain("Principal");
  });

  it("leaves one Internal Marks column to fill by hand when the Exam Cell set none", () => {
    const p = registerBookPages(input({ assessment: null }));
    expect(p[2]).toContain("Internal Marks");
    expect(p[2]).toContain(">Total<");
  });

  it("prints Mid 1 / Mid 2 / CIE before Internal Marks, AB for absent, and never adds them into Total", () => {
    const p = registerBookPages(input({
      assessment: {
        components: [], marks: {},
        extra: [
          { id: "mid1", name: "Mid 1", maxMarks: 25, values: { s0: 21, s1: "AB" } },
          { id: "mid2", name: "Mid 2", maxMarks: 25, values: {} },
          { id: "cie", name: "CIE", maxMarks: 50, values: { s0: 17.5 } },
        ],
        notes: ["CIE: units 1, 2 of 5 submitted"],
      },
    }));
    const head = p[2].slice(p[2].indexOf("<thead>"), p[2].indexOf("</thead>"));
    expect(head.indexOf("Mid 1 (25)")).toBeLessThan(head.indexOf("Mid 2 (25)"));
    expect(head.indexOf("CIE (50)")).toBeLessThan(head.indexOf("Internal Marks"));
    expect(p[2]).toContain('<td class="c">21</td><td class="c"></td><td class="c">17.5</td><td></td><td class="c" style="font-weight:600"></td>');
    expect(p[2]).toContain('<td class="c">AB</td>');
    const last = p[p.length - 1];
    expect(last).toContain("Mid marks from the frozen Mid sheets (AB = absent). CIE: units 1, 2 of 5 submitted. Total is the internal marks only.");
  });

  it("escapes names and puts the college logo in the header", () => {
    expect(pages[0]).toContain("A &lt;b&gt;&amp;&lt;/b&gt; B");
    // long names wrap instead of being cut off
    expect(pages[0]).toContain('<th class="l nm" scope="row"');
    expect(pages[2]).toContain('<th class="l nm" scope="row"');
    expect(pages[0]).toContain('<img src="https://example.test/logo.png"');
    expect(registerBookDocument("R", pages)).toContain("@page{size:A4 landscape");
  });

  it("still prints a sheet for a subject with no classes in the dates", () => {
    const p = registerBookPages(input({ book: buildBook([], []) }));
    expect(p).toHaveLength(2);
  });

  it("prints a B/F column (attended / held before the app) only when some student has brought-forward totals", () => {
    expect(pages[0]).not.toContain("<div>B/F</div>");
    const bfStudents = students.map((st, k) => (k === 0 ? { ...st, bf: { held: 27, attended: 24 } } : st));
    const bfPages = registerBookPages(input({ book: buildBook(columns, bfStudents), broughtForward: { from: "2026-08-31", to: "2026-11-18" } }));
    expect(bfPages[0]).toContain('<div>B/F</div><div class="sub">to 18/11</div>');
    expect(bfPages[0]).toContain('<td class="c">24/27</td>');
    expect(bfPages[0]).toContain("attended / held 31/08 – 18/11");
    expect(bfPages[0]).toContain("width:2.480%"); // the classes give 3.5% to B/F
    expect(pages[0]).toContain("width:2.620%");
    const row0 = buildBook(columns, bfStudents).rows[0];
    expect(bfPages[0]).toContain(`<td class="c">${row0.held}</td><td class="c">${row0.attended}</td>`);
  });
});
