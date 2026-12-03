import { logoSrc } from "@/lib/pdf/logo";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { formatDateTime } from "@/lib/utils";

// One student's attendance report (Student Attendance > Individual Student, and the student history page) as a
// formal A4 document: college letterhead, the student's particulars, the period, a summary strip (classes held /
// attended / overall % / subjects short), the subject-wise table with a remark per subject, the attendance rule,
// and signature lines - always on ONE A4 page (scaled down when long). Built in the browser from the rows on screen (filters applied).

export interface StudentReportData {
  college: { name: string; logoUrl?: string; affiliation?: string; address?: string };
  student: { rollNumber: string; name: string; course?: string | null; department: string; year: number | string; section?: string };
  /** "October 2026", "01/10/2026 to 31/10/2026", "Till now", "Semester II" ... */
  period: string;
  subjects: { name: string; held: number; attended: number; percent: number }[];
  total: { held: number; attended: number; percent: number } | null;
  /** Minimum required (75). */
  threshold: number;
  /** Shown when the table is narrowed by filters, so the reader knows it isn't every subject. */
  filtered?: boolean;
  /** Mid examination marks (optional - "Include Mid marks" when downloading): per subject, each Mid's total. */
  mids?: { code: string; name: string; mids: { midNumber: number; total: number | null; outOf: number; absent: boolean; final: boolean }[] }[];
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const pct = (n: number) => `${n.toFixed(2)}%`;
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

export function studentAttendanceReportHTML(d: StudentReportData): string {
  const short = d.subjects.filter((s) => s.held > 0 && s.percent < d.threshold);
  const overall = d.total?.percent ?? null;
  const overallOk = overall == null || overall >= d.threshold;
  const yearText = typeof d.student.year === "number" ? `${ROMAN[d.student.year] ?? d.student.year} Year` : String(d.student.year);
  const facts: [string, string][] = [
    ["Regd. No", d.student.rollNumber || "-"],
    ["Student Name", d.student.name],
    ["Course", d.student.course || "-"],
    ["Branch", d.student.department || "-"],
    ["Year", yearText],
    ["Section", d.student.section || "-"],
  ];
  const tile = (label: string, value: string, tone = "") =>
    `<div class="tile ${tone}"><div class="tv">${esc(value)}</div><div class="tl">${esc(label)}</div></div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>Student Attendance Report</title><style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 32px; font-family: Arial, Helvetica, sans-serif; color: #1a1f36; font-size: 12px; width: 210mm; }
    .lh { display: grid; grid-template-columns: 78px 1fr 78px; align-items: center; }
    .lh img { height: 66px; }
    .lh-c { text-align: center; }
    .lh-name { font-size: 19px; font-weight: bold; letter-spacing: .3px; margin: 0; text-transform: uppercase; color: #13235b; }
    .lh-sub { font-size: 11px; color: #4b5470; margin: 3px 0 0; }
    .rule { height: 3px; background: #13235b; margin: 10px 0 2px; }
    .rule2 { height: 1px; background: #13235b; margin: 0 0 14px; }
    .title { text-align: center; font-size: 15px; font-weight: bold; letter-spacing: 1.5px; margin: 0; color: #13235b; }
    .period { text-align: center; font-size: 11.5px; color: #4b5470; margin: 4px 0 14px; }
    table.facts { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    table.facts td { border: 1px solid #c9cfe0; padding: 6px 9px; font-size: 12px; }
    table.facts td.k { background: #f2f4fa; color: #4b5470; width: 16%; font-weight: bold; white-space: nowrap; }
    table.facts td.v { width: 33%; font-weight: 600; }
    .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .tile { border: 1px solid #c9cfe0; border-radius: 6px; padding: 9px 8px; text-align: center; background: #fafbfe; }
    .tile .tv { font-size: 18px; font-weight: bold; color: #13235b; }
    .tile .tl { font-size: 10.5px; color: #4b5470; margin-top: 2px; text-transform: uppercase; letter-spacing: .4px; }
    .tile.good .tv { color: #0b7a2e; } .tile.bad .tv { color: #c0262d; }
    table.subj { width: 100%; border-collapse: collapse; }
    table.subj th { background: #13235b; color: #fff; font-size: 11px; text-transform: uppercase; letter-spacing: .4px; padding: 7px 8px; border: 1px solid #13235b; }
    table.subj td { border: 1px solid #c9cfe0; padding: 5px 8px; font-size: 12px; }
    table.subj tbody tr:nth-child(even) td { background: #f7f8fc; }
    table.subj td.n { text-align: center; font-variant-numeric: tabular-nums; }
    table.subj td.low { color: #c0262d; font-weight: bold; }
    table.subj td.ok { color: #0b7a2e; }
    table.subj tfoot td { background: #e6eaf5; font-weight: bold; border: 1px solid #13235b; }
    .sec { margin: 16px 0 6px; font-size: 13px; font-weight: bold; letter-spacing: 1px; color: #13235b; text-transform: uppercase; border-bottom: 2px solid #13235b; padding-bottom: 4px; }
    table.subj td.ab { color: #c0262d; font-weight: bold; }
    .none { font-size: 11.5px; color: #4b5470; margin: 6px 0 0; }
    .note { margin-top: 10px; font-size: 10.5px; color: #4b5470; line-height: 1.5; }
    .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 30px; margin-top: 48px; text-align: center; font-size: 12px; font-weight: bold; }
    .sign div { border-top: 1px solid #1a1f36; padding-top: 6px; }
    .foot { margin-top: 20px; display: flex; justify-content: space-between; font-size: 9.5px; color: #8a91a8; border-top: 1px solid #e1e5ef; padding-top: 6px; }
  </style></head><body>
    <div class="lh"><img src="${logoSrc(d.college.logoUrl)}" alt="" /><div class="lh-c">
      <p class="lh-name">${esc(d.college.name)}</p>
      ${d.college.affiliation ? `<p class="lh-sub">${esc(d.college.affiliation)}</p>` : ""}
      ${d.college.address ? `<p class="lh-sub">${esc(d.college.address)}</p>` : ""}
    </div><span></span></div>
    <div class="rule"></div><div class="rule2"></div>
    <p class="title">STUDENT ATTENDANCE REPORT</p>
    <p class="period">Period: <b>${esc(d.period)}</b></p>

    <table class="facts"><tbody>
      ${[0, 2, 4].map((i) => `<tr><td class="k">${esc(facts[i][0])}</td><td class="v">${esc(facts[i][1])}</td><td class="k">${esc(facts[i + 1][0])}</td><td class="v">${esc(facts[i + 1][1])}</td></tr>`).join("")}
    </tbody></table>

    <div class="tiles">
      ${tile("Classes Held", String(d.total?.held ?? 0))}
      ${tile("Classes Attended", String(d.total?.attended ?? 0))}
      ${tile("Overall Attendance", overall == null ? "-" : pct(overall), overallOk ? "good" : "bad")}
      ${tile(`Subjects Below ${d.threshold}%`, String(short.length), short.length ? "bad" : "good")}
    </div>

    <table class="subj">
      <thead><tr><th style="width:7%">Sl. No</th><th style="text-align:left">Subject</th><th style="width:12%">Classes Held</th><th style="width:12%">Attended</th><th style="width:12%">Percentage</th><th style="width:14%">Remarks</th></tr></thead>
      <tbody>${d.subjects.map((s, i) => {
        const low = s.held > 0 && s.percent < d.threshold;
        return `<tr><td class="n">${i + 1}</td><td>${esc(s.name)}</td><td class="n">${s.held}</td><td class="n">${s.attended}</td><td class="n ${low ? "low" : ""}">${pct(s.percent)}</td><td class="n ${low ? "low" : "ok"}">${low ? "Shortage" : "Satisfactory"}</td></tr>`;
      }).join("")}</tbody>
      ${d.total ? `<tfoot><tr><td></td><td>TOTAL</td><td class="n">${d.total.held}</td><td class="n">${d.total.attended}</td><td class="n">${pct(d.total.percent)}</td><td class="n">${d.total.percent < d.threshold ? "Shortage" : short.length ? `Short in ${short.length} subject${short.length === 1 ? "" : "s"}` : "Satisfactory"}</td></tr></tfoot>` : ""}
    </table>
    ${midsHTML(d.mids)}
    <p class="note">
      Minimum attendance required: <b>${d.threshold}%</b> in each subject and overall. Percentage = classes attended / classes held x 100;
      classes are counted from the student's date of joining, and On Duty periods are left out of both.
      ${d.filtered ? "<br><b>Note:</b> this report lists only the subjects selected by the filters on screen." : ""}
      ${d.mids?.some((x) => x.mids.some((m) => !m.final)) ? "<br><b>*</b> Mid marks submitted by the faculty, not yet finalised by the Exam Cell." : ""}
    </p>

    <div class="sign"><div>Class In-charge</div><div>Head of the Department</div><div>Principal</div></div>
    <div class="foot"><span>${esc(d.college.name)}</span><span>Generated on ${esc(formatDateTime(new Date()))}</span></div>
  </body></html>`;
}

/** "Mid Examination Marks": a row per subject, a column per Mid ("18 / 30", "AB", "-" = no marks yet). */
function midsHTML(mids: StudentReportData["mids"]): string {
  if (!mids) return "";
  if (mids.length === 0) return `<p class="sec">Mid Examination Marks</p><p class="none">No Mid marks have been entered for this student's class yet.</p>`;
  const nums = [...new Set(mids.flatMap((x) => x.mids.map((m) => m.midNumber)))].sort((a, b) => a - b);
  const cell = (m: NonNullable<StudentReportData["mids"]>[number]["mids"][number] | undefined) => {
    if (!m) return `<td class="n">-</td>`;
    const star = m.final ? "" : "*";
    if (m.absent) return `<td class="n ab">AB${star}</td>`;
    return `<td class="n">${m.total == null ? "-" : `${m.total} / ${m.outOf}`}${star}</td>`;
  };
  return `<p class="sec">Mid Examination Marks</p>
    <table class="subj">
      <thead><tr><th style="width:7%">Sl. No</th><th style="width:14%">Code</th><th style="text-align:left">Subject</th>${nums.map((n) => `<th style="width:13%">Mid-${n}</th>`).join("")}</tr></thead>
      <tbody>${mids.map((x, i) => `<tr><td class="n">${i + 1}</td><td class="n">${esc(x.code || "-")}</td><td>${esc(x.name)}</td>${nums.map((n) => cell(x.mids.find((m) => m.midNumber === n))).join("")}</tr>`).join("")}</tbody>
    </table>`;
}

export async function downloadStudentAttendanceReport(d: StudentReportData, filename: string): Promise<void> {
  // Always ONE A4 page: a long report (many subjects + Mid marks) is scaled down to fit, never split.
  await renderHtmlToPdf(studentAttendanceReportHTML(d), filename.endsWith(".pdf") ? filename : `${filename}.pdf`, { fitOnePage: true });
}
