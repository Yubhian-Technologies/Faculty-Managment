import { renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { buildReportPdfHtml, type ReportCollege } from "@/lib/timetable/reportPdf";
import { REGISTER_LEGEND, type AttendanceRegister } from "./register";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

// The Attendance Register as the college's printed book draws it: A4 landscape, college letterhead, "Name of the
// Dept." and Month / Year over the table, Sl. No | Name | Designation | Session (FN over AN) | 1 .. 31 | Remarks.
// One department per section of the file (each starts on a new page); a person is one table row with the FN mark
// over the AN mark in each day box, so a page never splits a person's two lines.
export async function downloadAttendanceRegisterPdf(opts: {
  college?: ReportCollege;
  register: AttendanceRegister;
  /** The name to print for a person (display-name settings). */
  nameOf: (uid: string, name: string) => string;
  filename: string;
}): Promise<void> {
  const { register } = opts;
  const days = register.days;
  const dayNums = Array.from({ length: days }, (_, i) => i + 1);
  const sunday = dayNums.map((d) => new Date(Date.UTC(register.year, register.month - 1, d)).getUTCDay() === 0);
  const weekday = dayNums.map((d) => WEEKDAY_LETTER[new Date(Date.UTC(register.year, register.month - 1, d)).getUTCDay()]);

  // Fixed columns get room; the day boxes share what is left evenly.
  const fixed = { sl: 3, name: 14, desig: 9, session: 3.2, remarks: 9 };
  const dayWidth = (100 - Object.values(fixed).reduce((a, b) => a + b, 0)) / days;
  const cols = [fixed.sl, fixed.name, fixed.desig, fixed.session, ...dayNums.map(() => dayWidth), fixed.remarks];
  const colgroup = `<colgroup>${cols.map((w) => `<col style="width:${w.toFixed(3)}%">`).join("")}</colgroup>`;

  const head = `<tr>
    <th class="cell"><div class="hd">Sl.<br>No.</div></th>
    <th class="cell"><div class="hd">NAME</div></th>
    <th class="cell"><div class="hd">Designation</div></th>
    <th class="cell"><div class="hd sm">Session</div></th>
    ${dayNums.map((d, i) => `<th class="cell${sunday[i] ? " sun" : ""}"><div class="hd">${d}<span class="wd">${weekday[i]}</span></div></th>`).join("")}
    <th class="cell"><div class="hd">Remarks</div></th>
  </tr>`;

  const halves = (fn: string, an: string) => `<div class="pair"><div class="h">${escapeHtml(fn)}</div><div class="h an">${escapeHtml(an)}</div></div>`;
  const mark = (m: string) => (m === "LOP" ? `<b class="ab">LOP</b>` : escapeHtml(m));

  const htmls = register.departments.map((dept) => {
    const body = dept.people.map((p, n) => `<tr>
      <td class="cell"><div class="txt c">${n + 1}</div></td>
      <td class="cell"><div class="txt">${escapeHtml(opts.nameOf(p.uid, p.name))}</div></td>
      <td class="cell"><div class="txt">${escapeHtml(p.designation || "-")}</div></td>
      <td class="cell">${halves("FN", "AN")}</td>
      ${dayNums.map((_, i) => `<td class="cell${sunday[i] ? " sun" : ""}"><div class="pair"><div class="h">${mark(p.fn[i] ?? "")}</div><div class="h an">${mark(p.an[i] ?? "")}</div></div></td>`).join("")}
      <td class="cell"><div class="txt sm">${escapeHtml(p.remarks)}</div></td>
    </tr>`).join("");

    const legend = REGISTER_LEGEND.map(([k, v]) => `<b>${escapeHtml(k)}</b> ${escapeHtml(v)}`).join(" &nbsp;·&nbsp; ");
    const bodyHtml = `<style>
        table.register { width:100%; table-layout:fixed; border-collapse:separate; border-spacing:0; border-top:1px solid #444; border-left:1px solid #444; font-size:7pt; }
        table.register .cell { border-right:1px solid #444; border-bottom:1px solid #444; padding:0; vertical-align:middle; }
        table.register thead th { background:#eee; font-weight:700; }
        table.register .sun { background:#f1f1f1; }
        .hd { display:flex; flex-direction:column; align-items:center; justify-content:center; min-height:26px; text-align:center; line-height:1.1; font-size:7pt; }
        .hd .wd { font-weight:400; font-size:5.5pt; }
        .sm { font-size:6pt !important; }
        .txt { padding:2px 3px; line-height:1.15; overflow-wrap:anywhere; }
        .txt.c { text-align:center; }
        .pair { display:flex; flex-direction:column; }
        .pair .h { height:13px; line-height:13px; text-align:center; font-size:6.3pt; white-space:nowrap; overflow:hidden; }
        .pair .h.an { border-top:1px solid #999; }
        .ab { font-weight:700; }
        .legend { margin-top:6px; font-size:6.8pt; line-height:1.5; }
        .signs { display:flex; justify-content:space-between; margin-top:28px; font-size:8pt; font-weight:700; }
      </style>
      <table class="register" cellspacing="0" cellpadding="0">${colgroup}<thead>${head}</thead><tbody>${body}</tbody></table>
      <div class="legend">${legend}. A blank box = nothing recorded, or a missing check-in / check-out still waiting for the HOD. Remarks give days (a half = 0.5); Late is counted in P too.</div>
      ${register.notes.length ? `<div class="legend">${register.notes.map(escapeHtml).join(" ")}</div>` : ""}
      <div class="signs"><span>Signature of the HOD</span><span>Signature of the Principal</span></div>`;

    return buildReportPdfHtml({
      college: opts.college,
      title: "ATTENDANCE REGISTER",
      subtitle: `Name of the Dept.: ${dept.name}   |   Month: ${MONTHS[register.month - 1]}   |   Year: ${register.year}`,
      bodyHtml,
      landscape: true,
    });
  });
  await renderMultiHtmlToPdf(htmls, opts.filename.endsWith(".pdf") ? opts.filename : `${opts.filename}.pdf`, { landscape: true, pageNumbers: true });
}
