import { logoSrc } from "@/lib/pdf/logo";
import { ROMAN, semesterHeading, durationLabel, isBoldRow, type AcademicCalendar } from "@/lib/college/academicCalendar";

// Print-ready HTML (A4 portrait) for an Academic Calendar, laid out like the college's printed sheet: letterhead,
// Ref.No. / Date, "ACADEMIC CALENDAR FOR II B.TECH", the intro line, then ONE table - a banner row per semester,
// then Description | From | To | Duration (Weeks) - and a Principal line. No "Copy To" block.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dmy = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
// As on the printed sheet: the commencement rows, holidays and vacations are bold. Decided by the row's wording only -
// the editor no longer asks for a type, so the stored one can't be relied on.
const isBold = isBoldRow;

/** "Bachelor of Technology" -> "B.Tech" (a programme already written short is left as it is). */
const SHORT_PROGRAMMES: [RegExp, string][] = [
  [/^bachelor of technology$/i, "B.Tech"], [/^master of technology$/i, "M.Tech"], [/^master of business administration$/i, "MBA"],
  [/^master of computer applications$/i, "MCA"], [/^bachelor of pharmacy$/i, "B.Pharm"], [/^master of pharmacy$/i, "M.Pharm"],
  [/^bachelor of science$/i, "B.Sc"], [/^master of science$/i, "M.Sc"], [/^bachelor of computer applications$/i, "BCA"],
];
export const programmeShort = (name: string) => SHORT_PROGRAMMES.find(([re]) => re.test(name.trim()))?.[1] ?? name;

const STYLE = `
  body { font-family: "Times New Roman", Georgia, serif; margin: 0; color: #000; font-size: 15px; }
  .page { width: 210mm; padding: 12mm 14mm; box-sizing: border-box; }
  .pdf-page-header { display: flex; align-items: center; justify-content: center; gap: 14px; margin-bottom: 4px; }
  .pdf-page-header img { height: 64px; }
  .hd { text-align: center; }
  .college { font-size: 20px; font-weight: bold; margin: 0; text-transform: uppercase; }
  .sub { font-size: 12px; margin: 2px 0 0; }
  .meta { display: flex; justify-content: space-between; font-size: 15px; margin: 14px 4px 16px; }
  h2 { text-align: center; font-size: 19px; margin: 0 0 14px; font-weight: bold; letter-spacing: .3px; }
  p.intro { margin: 0 0 14px; text-align: center; font-size: 15px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #000; padding: 3px 8px; text-align: center; line-height: 1.25; }
  td.desc, th.desc { text-align: left; }
  th.desc { text-align: center; }
  th.dur, td.dur { width: 17%; }
  th.dt, td.dt { width: 18%; }
  tr.banner td { text-align: center; font-weight: bold; }
  tr.head th { font-weight: bold; padding: 6px 8px; font-size: 16px; }
  tr.bold td { font-weight: bold; }
  tr { break-inside: avoid-page; }
  .sign { margin-top: 46px; text-align: right; font-weight: bold; padding-right: 18mm; }
`;

export function getAcademicCalendarHTML(d: {
  college: { name: string; affiliation?: string; address?: string; logoUrl?: string };
  calendar: Pick<AcademicCalendar, "programme" | "academicYear" | "year" | "batch" | "refNo" | "issuedOn" | "semesters">;
  /** Printed under the title when the calendar is one department's own. */
  department?: string;
  /** The revised calendar: titled "REVISED ACADEMIC CALENDAR ...". */
  revised?: boolean;
}): string {
  const c = { ...d.calendar, programme: programmeShort(d.calendar.programme) };
  const yr = `${ROMAN[c.year] ?? c.year} ${c.programme}`.trim();
  const semNos = [...c.semesters].map((x) => x.semester).sort((a, b) => a - b);
  const semLabel = `${semNos.map((n) => ROMAN[n] ?? n).join(" &amp; ")} Semester`;
  const rows = [...c.semesters].sort((a, b) => a.semester - b.semester).map((s) => `
    <tr class="banner"><td colspan="4">${esc(semesterHeading(c, s.semester))}</td></tr>
    <tr class="head"><th class="desc">Description</th><th class="dt">From</th><th class="dt">To</th><th class="dur">Duration<br/>(Weeks)</th></tr>
    ${s.rows.map((r) => `<tr${isBold(r) ? ' class="bold"' : ""}><td class="desc">${esc(r.description)}</td><td class="dt">${dmy(r.from)}</td><td class="dt">${dmy(r.to)}</td><td class="dur">${durationLabel(r)}</td></tr>`).join("")}`).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>${STYLE}</style></head><body><div class="page">
    <div class="pdf-page-header"><img src="${logoSrc(d.college.logoUrl)}" alt="College logo" /><div class="hd">
      <p class="college">${esc(d.college.name)}</p>
      ${d.college.affiliation ? `<p class="sub">${esc(d.college.affiliation)}</p>` : ""}${d.college.address ? `<p class="sub">${esc(d.college.address)}</p>` : ""}
    </div></div>
    <div class="meta"><span>Ref.No. ${esc(c.refNo ?? "")}</span><span>Date: ${dmy(c.issuedOn ?? "")}</span></div>
    <h2>${d.revised ? "REVISED " : ""}ACADEMIC CALENDAR FOR ${esc(yr.toUpperCase())}${d.department ? ` &ndash; ${esc(d.department.toUpperCase())}` : ""}</h2>
    <p class="intro">The ${d.revised ? "Revised " : ""}Academic Calendar for ${esc(yr)} - ${semLabel} for the Academic Year ${esc(c.academicYear)}.</p>
    <table>${rows}</table>
    <div class="sign">PRINCIPAL</div>
  </div></body></html>`;
}
