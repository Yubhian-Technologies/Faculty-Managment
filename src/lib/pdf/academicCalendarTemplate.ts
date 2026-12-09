import { logoSrc } from "@/lib/pdf/logo";
import { ROMAN, semesterHeading, weeksOf, type AcademicCalendar, type CalendarRow } from "@/lib/college/academicCalendar";

// Print-ready HTML (A4 portrait) for an Academic Calendar, laid out like the college's printed sheet: letterhead,
// Ref.No. / Date, "ACADEMIC CALENDAR FOR II B.TECH", the intro line, then ONE table - a banner row per semester,
// then Description | From | To | Duration (Weeks) - and a Principal line. No "Copy To" block.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dmy = (d: string) => (d ? `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` : "");
const BOLD = new Set<CalendarRow["kind"]>(["END_EXAM", "COMMENCEMENT"]);

const STYLE = `
  body { font-family: "Times New Roman", Georgia, serif; margin: 0; color: #111; font-size: 13px; }
  .page { width: 210mm; padding: 12mm 14mm; box-sizing: border-box; }
  .pdf-page-header { display: flex; align-items: center; justify-content: center; gap: 14px; margin-bottom: 4px; }
  .pdf-page-header img { height: 64px; }
  .hd { text-align: center; }
  .college { font-size: 19px; font-weight: bold; margin: 0; text-transform: uppercase; color: #1f3b73; }
  .sub { font-size: 11px; margin: 2px 0 0; }
  hr.rule { border: 0; border-top: 2px solid #1f3b73; margin: 8px 0 12px; }
  .meta { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 14px; }
  h2 { text-align: center; font-size: 16px; margin: 0 0 14px; color: #1f3b73; letter-spacing: .3px; }
  p.intro { margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #555; padding: 4px 8px; text-align: center; }
  td.desc, th.desc { text-align: left; }
  tr.banner td { text-align: center; font-weight: bold; background: #f2f2f2; }
  tr.head th { font-weight: bold; }
  tr.bold td { font-weight: bold; }
  tr { break-inside: avoid-page; }
  .sign { margin-top: 46px; text-align: right; font-weight: bold; padding-right: 18mm; }
`;

export function getAcademicCalendarHTML(d: {
  college: { name: string; affiliation?: string; address?: string; logoUrl?: string };
  calendar: Pick<AcademicCalendar, "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters">;
  /** Printed under the title when the calendar is one department's own. */
  department?: string;
}): string {
  const c = d.calendar;
  const yr = `${ROMAN[c.year] ?? c.year} ${c.programme}`.trim();
  const rows = [...c.semesters].sort((a, b) => a.semester - b.semester).map((s) => `
    <tr class="banner"><td colspan="4">${esc(semesterHeading(c, s.semester))}</td></tr>
    <tr class="head"><th class="desc">Description</th><th>From</th><th>To</th><th>Duration (Weeks)</th></tr>
    ${s.rows.map((r) => { const w = weeksOf(r); return `<tr${BOLD.has(r.kind) ? ' class="bold"' : ""}><td class="desc">${esc(r.description)}</td><td>${dmy(r.from)}</td><td>${dmy(r.to)}</td><td>${w ? `${w}W` : ""}</td></tr>`; }).join("")}`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>${STYLE}</style></head><body><div class="page">
    <div class="pdf-page-header"><img src="${logoSrc(d.college.logoUrl)}" alt="College logo" /><div class="hd">
      <p class="college">${esc(d.college.name)}</p>
      ${d.college.affiliation ? `<p class="sub">${esc(d.college.affiliation)}</p>` : ""}${d.college.address ? `<p class="sub">${esc(d.college.address)}</p>` : ""}
    </div></div>
    <hr class="rule" />
    <div class="meta"><span>${c.refNo ? `Ref.No. ${esc(c.refNo)}` : ""}</span><span>${c.issuedOn ? `Date: ${dmy(c.issuedOn)}` : ""}</span></div>
    <h2>ACADEMIC CALENDAR FOR ${esc(yr.toUpperCase())}${d.department ? ` &ndash; ${esc(d.department.toUpperCase())}` : ""}</h2>
    <p class="intro">The Academic Calendar for ${esc(yr)} I &amp; II Semesters for the Academic Year ${esc(c.academicYear)}.</p>
    <table>${rows}</table>
    <div class="sign">PRINCIPAL</div>
  </div></body></html>`;
}
