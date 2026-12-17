// The college's "Feedback on Faculty by Students" sheet: one subject + section on one A4 page. Scores are out of
// 100 (stars averaged over the students who answered). Pure HTML; the PDF is made in the browser.
import { logoSrc } from "@/lib/pdf/logo";
import { dmy } from "@/lib/utils";
import type { FeedbackTargetSummary } from "@/types/subjectFeedback";

export interface FacultyFeedbackSheet {
  summary: FeedbackTargetSummary;
  /** YYYY-MM-DD */
  date: string;
  college: { name: string; address?: string; affiliation?: string; logoUrl?: string | null };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const roman = (n: number) => ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"][n] ?? String(n);
const letter = (i: number) => String.fromCharCode(65 + i);
const cell = (score: number | null) => `<td class="n">${score ?? "-"}</td>`;

export function getFacultyFeedbackHTML({ summary, date, college }: FacultyFeedbackSheet): string {
  const t = summary.target;
  const classLabel = `${roman(t.year)} ${t.courseName ?? "Year"}${t.semester ? ` - ${roman(t.semester)} SEM` : ""}`;

  // Questions without a heading (a college's own set) print as one unheaded list.
  const groups: { name: string; rows: FeedbackTargetSummary["questions"] }[] = [];
  for (const q of summary.questions) {
    const name = q.category ?? "";
    const group = groups.find((g) => g.name === name);
    if (group) group.rows.push(q);
    else groups.push({ name, rows: [q] });
  }
  const questionRows = groups.map((g, gi) =>
    (g.name ? `<tr><th colspan="3">${letter(gi)}. ${esc(g.name.toUpperCase())}</th></tr>` : "")
    + g.rows.map((q, i) => `<tr><td class="s">${i + 1}.</td><td>${esc(q.text)}</td>${cell(q.score)}</tr>`).join(""),
  ).join("");
  const resultRows = summary.categories.map((c, i) => `<tr class="b"><td class="s">${letter(i)}.</td><td>${esc(c.name.toUpperCase())}</td>${cell(c.score)}</tr>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: "Times New Roman", serif; color: #000; font-size: 13px; }
    .page { width: 794px; padding: 40px 70px; }
    .head { position: relative; text-align: center; margin-bottom: 18px; min-height: 90px; padding: 0 100px; }
    .head img { position: absolute; left: 0; top: 0; max-width: 90px; max-height: 90px; }
    .head h1 { font-size: 19px; } .head h2 { font-size: 15px; margin-top: 4px; } .head p { font-size: 12px; margin-top: 3px; }
    .title { text-align: center; font-weight: bold; font-size: 15px; margin-bottom: 20px; }
    .meta { display: flex; justify-content: space-between; font-weight: bold; margin-bottom: 14px; gap: 16px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; margin-bottom: 26px; }
    td, th { border: 1px solid #000; padding: 4px 6px; } th { text-align: center; }
    .s { width: 36px; text-align: center; } .n { width: 76px; }
    .b td { font-weight: bold; } .c { text-align: center; font-weight: bold; }
  </style></head><body><div class="page">
    <div class="head">
      <img src="${logoSrc(college.logoUrl)}" alt="College logo">
      <h1>${esc(college.name.toUpperCase())}</h1>
      ${college.address ? `<h2>${esc(college.address)}</h2>` : ""}
      ${college.affiliation ? `<p>${esc(college.affiliation)}</p>` : ""}
    </div>
    <div class="title">FEEDBACK ON FACULTY BY STUDENTS</div>
    <div class="meta"><span>ACADEMIC YEAR: ${esc(summary.academicYear)}</span><span>DATE: ${esc(dmy(date))}</span></div>
    <div class="meta"><span>CLASS: ${esc(classLabel)}</span><span>SECTION: ${esc(t.sectionName)}</span></div>
    <div class="meta"><span>STAFF MEMBER: ${esc(t.facultyName)}</span></div>
    <div class="meta"><span>DEPARTMENT: ${esc(t.department)}</span></div>
    <div class="meta"><span>SUBJECT NAME: ${esc(t.subjectName)}</span></div>
    <table>${questionRows}</table>
    <table>
      <tr><th colspan="3">RESULTS</th></tr>
      ${resultRows}
      <tr><td class="c" colspan="2">TOTAL RESPONSE FROM STUDENTS</td><td class="n c">${summary.score ?? "-"}</td></tr>
      <tr><td class="c" colspan="2">TOTAL NO. OF STUDENTS ATTEMPTED</td><td class="n c">${summary.responses} / ${t.strength}</td></tr>
    </table>
  </div></body></html>`;
}
