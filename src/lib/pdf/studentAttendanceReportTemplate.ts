import { logoSrc } from "@/lib/pdf/logo";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { formatDateTime } from "@/lib/utils";

// One student's attendance (and, when asked, Mid marks) report (Student Attendance > Individual Student, and the student history page) as a
// formal A4 document: college letterhead, the student's particulars, a summary strip (classes held / attended /
// aggregate %), "Attendance as on <date>" subject-wise held / attended with the aggregate, the 75% aggregate rule,
// and signature lines - always on ONE A4 page (scaled down when long). Built in the browser from the rows on screen (filters applied).

export interface StudentReportData {
  college: { name: string; logoUrl?: string; affiliation?: string; address?: string };
  student: { rollNumber: string; name: string; course?: string | null; department: string; year: number | string; section?: string; photoUrl?: string | null };
  /** "Theory" / "Labs" / "Non Teaching": the report lists only that group of subjects. */
  categoryLabel?: string;
  /** The attendance is as on this date ("YYYY-MM-DD"): the range's last day, never later than today. */
  asOn: string;
  /** `group` = the heading (Theory / Practical / Co-Curricular) the subject is listed under; numbering restarts in each group. */
  subjects: { name: string; held: number; attended: number; percent: number; group?: string }[];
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
/** "YYYY-MM-DD" -> "DD/MM/YYYY". */
const dmyOf = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };

export function studentAttendanceReportHTML(d: StudentReportData): string {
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
    body { margin: 0; padding: 24px 32px; font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 12px; width: 210mm; }
    .lh { display: grid; grid-template-columns: 78px 1fr 78px; align-items: center; }
    .lh img { height: 66px; }
    .lh-c { text-align: center; }
    .lh-name { font-size: 19px; font-weight: bold; letter-spacing: .3px; margin: 0; text-transform: uppercase; color: #000; }
    .lh-sub { font-size: 11px; color: #000; margin: 3px 0 0; }
    .rule { height: 3px; margin: 10px 0 2px; }
    .rule2 { height: 1px; margin: 0 0 14px; }
    .title { text-align: center; font-size: 15px; font-weight: bold; letter-spacing: 1.5px; margin: 0; color: #000; }
    .title { margin-bottom: 14px; }
    .who { display: flex; gap: 14px; align-items: flex-start; margin-bottom: 14px; }
    .who table.facts { margin-bottom: 0; flex: 1; }
    .photo { width: 84px; height: 104px; object-fit: cover; border: 1px solid #000; }
    table.facts { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    table.facts td { border: 1px solid #000; padding: 6px 9px; font-size: 12px; }
    table.facts td.k { color: #000; width: 16%; font-weight: bold; white-space: nowrap; }
    table.facts td.v { width: 33%; font-weight: 600; }
    .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
    .tile { border: 1px solid #000; border-radius: 6px; padding: 9px 8px; text-align: center; }
    .tile .tv { font-size: 18px; font-weight: bold; color: #000; }
    .tile .tl { font-size: 10.5px; color: #000; margin-top: 2px; text-transform: uppercase; letter-spacing: .4px; }
    .tile.good .tv { color: #000; } .tile.bad .tv { color: #000; }
    table.subj { width: 100%; border-collapse: collapse; }
    table.subj th { color: #000; font-size: 11px; text-transform: uppercase; letter-spacing: .4px; padding: 7px 8px; border: 1px solid #000; }
    table.subj td { border: 1px solid #000; padding: 5px 8px; font-size: 12px; }

    table.subj td.n { text-align: center; font-variant-numeric: tabular-nums; }
    table.subj td.low { color: #000; font-weight: bold; }
    table.subj td.ok { color: #000; }
    table.subj tfoot td { font-weight: bold; border: 1px solid #000; }
    .sec { margin: 16px 0 6px; font-size: 13px; font-weight: bold; letter-spacing: 1px; color: #000; text-transform: uppercase; border-bottom: 2px solid #000; padding-bottom: 4px; }
    table.subj td.ab { color: #000; font-weight: bold; }
    .none { font-size: 11.5px; color: #000; margin: 6px 0 0; }
    .note { margin-top: 10px; font-size: 10.5px; color: #000; line-height: 1.5; }
    .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 30px; margin-top: 48px; text-align: center; font-size: 12px; font-weight: bold; }
    .sign div { border-top: 1px solid #000; padding-top: 6px; }
    .foot { margin-top: 20px; display: flex; justify-content: space-between; font-size: 9.5px; color: #000; border-top: 1px solid #000; padding-top: 6px; }
  </style></head><body>
    <div class="lh"><img src="${logoSrc(d.college.logoUrl)}" alt="" /><div class="lh-c">
      <p class="lh-name">${esc(d.college.name)}</p>
      ${d.college.affiliation ? `<p class="lh-sub">${esc(d.college.affiliation)}</p>` : ""}
      ${d.college.address ? `<p class="lh-sub">${esc(d.college.address)}</p>` : ""}
    </div><span></span></div>
    <div class="rule"></div><div class="rule2"></div>
    <p class="title">${d.mids ? "STUDENT ATTENDANCE &amp; MID MARKS" : "STUDENT ATTENDANCE"}</p>

    <div class="who">
    <table class="facts"><tbody>
      ${[0, 2, 4].map((i) => `<tr><td class="k">${esc(facts[i][0])}</td><td class="v">${esc(facts[i][1])}</td><td class="k">${esc(facts[i + 1][0])}</td><td class="v">${esc(facts[i + 1][1])}</td></tr>`).join("")}
    </tbody></table>
    ${d.student.photoUrl ? `<img class="photo" src="${esc(d.student.photoUrl)}" alt="" />` : ""}
    </div>

    <div class="tiles">
      ${tile("Classes Held", String(d.total?.held ?? 0))}
      ${tile("Classes Attended", String(d.total?.attended ?? 0))}
      ${tile("Aggregate Attendance", overall == null ? "-" : pct(overall), overallOk ? "good" : "bad")}
    </div>

    <p class="sec">Attendance as on ${esc(dmyOf(d.asOn))}${d.categoryLabel ? ` - ${esc(d.categoryLabel)} Subjects` : ""}</p>
    <table class="subj">
      <thead><tr><th style="width:8%">Sl. No</th><th style="text-align:left">Subject</th><th style="width:17%">Classes Held</th><th style="width:17%">Classes Attended</th></tr></thead>
      <tbody>${(() => {
        let last: string | undefined;
        let n = 0;
        return d.subjects.map((s) => {
          const head = s.group && s.group !== last ? `<tr><td colspan="4" style="font-weight:bold;text-align:left">${esc(s.group)}</td></tr>` : "";
          if (s.group !== last) { last = s.group; n = 0; }
          n += 1;
          return `${head}<tr><td class="n">${n}</td><td>${esc(s.name)}</td><td class="n">${s.held}</td><td class="n">${s.attended}</td></tr>`;
        }).join("");
      })()}</tbody>
      ${d.total ? `<tfoot>
        <tr><td></td><td>TOTAL</td><td class="n">${d.total.held}</td><td class="n">${d.total.attended}</td></tr>
        <tr><td></td><td>AGGREGATE ATTENDANCE</td><td class="n ${overallOk ? "ok" : "low"}" colspan="2">${pct(d.total.percent)} &nbsp;-&nbsp; ${overallOk ? "Satisfactory" : "Shortage"}</td></tr>
      </tfoot>` : ""}
    </table>
    ${midsHTML(d.mids)}
    <p class="note">
      Minimum requirement: at least <b>${d.threshold}%</b> aggregate attendance across all subjects (total classes attended / total classes held x 100).
      Classes are counted from the student's date of joining; On Duty periods are left out of both.
      ${d.categoryLabel ? `<br><b>Note:</b> this report lists only the ${esc(d.categoryLabel)} subjects; the aggregate is of those subjects.` : ""}
      ${d.filtered ? "<br><b>Note:</b> this report lists only the subjects selected by the filters on screen." : ""}
      ${d.mids?.some((x) => x.mids.some((m) => !m.final)) ? "<br><b>*</b> Mid marks submitted by the faculty, not yet finalised by the Exam Cell." : ""}
    </p>

    <div class="sign"><div>Class In-charge</div><div>Head of the Department</div><div>Principal</div></div>
    <div class="foot"><span>${esc(d.college.name)}</span><span>Date: ${esc(new Date().toLocaleDateString("en-GB"))}</span></div>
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
