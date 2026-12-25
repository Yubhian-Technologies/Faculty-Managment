import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { buildReportPdfHtml, reportCell, type ReportCollege } from "@/lib/timetable/reportPdf";
import { flatHeader, REPORT_COLUMNS } from "./rules";

// The Faculty Monthly Report as a printable page: college letterhead, A4 landscape, group headings over the
// columns (Attendance, Leave Taken, Permissions, Classes), the rows as filtered on screen and a totals row.
// Letterhead and header repeat on every page.
export async function downloadFacultyMonthlyPdf(opts: {
  college?: ReportCollege;
  subtitle: string;
  /** Row cells in REPORT_COLUMNS order, already named for display; the last row is the totals. */
  rows: (string | number)[][];
  filename: string;
}): Promise<void> {
  const groups = REPORT_COLUMNS.reduce<{ name: string; span: number }[]>((acc, c) => {
    const last = acc[acc.length - 1];
    if (last && last.name === c.group) last.span++;
    else acc.push({ name: c.group, span: 1 });
    return acc;
  }, []);
  // Name / department / role get room; the figures share the rest evenly.
  const widths = REPORT_COLUMNS.map((_, i) => (i === 0 ? "13%" : i === 1 ? "8%" : i === 2 ? "4%" : `${(75 / (REPORT_COLUMNS.length - 3)).toFixed(2)}%`));
  const head = `<tr>${groups.map((g) => reportCell(g.name, { head: true, colspan: g.span })).join("")}</tr>
    <tr>${REPORT_COLUMNS.map((c, i) => reportCell(c.label, { head: true, width: widths[i] })).join("")}</tr>`;
  const last = opts.rows.length - 1;
  const body = opts.rows.map((r, n) =>
    `<tr${n === last ? ' style="font-weight:700"' : ""}>${r.map((v, i) => reportCell(v, { left: i < 3 })).join("")}</tr>`
  ).join("");
  const bodyHtml = `<style>table.report{font-size:7.5pt} table.report .fx{min-height:18px;padding:0 3px} table.report thead th{background:#eee}</style>
    <table class="report" cellspacing="0" cellpadding="0"><colgroup>${widths.map((w) => `<col style="width:${w}">`).join("")}</colgroup>
    <thead>${head}</thead><tbody>${body}</tbody></table>
    <p style="margin-top:6px;font-size:7pt">${escapeHtml("Leave is in days (Total Leave leaves out On Duty). Permissions: Approved short permissions, their Hours, and Standing attendance permissions active in the month. Classes: submitted student attendance posted by the person.")}</p>`;
  const html = buildReportPdfHtml({ college: opts.college, title: "FACULTY MONTHLY REPORT", subtitle: opts.subtitle, bodyHtml, landscape: true });
  await renderHtmlToPdf(html, opts.filename.endsWith(".pdf") ? opts.filename : `${opts.filename}.pdf`, { landscape: true, pageNumbers: true });
}

export const monthlyReportHeaders = REPORT_COLUMNS.map(flatHeader);

import { classText, permissionText, type IndividualReport } from "./individual";
import { hoursText } from "./rules";

const dmyOf = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** One person's month as a printable page: the month's figures, then every day with attendance, leave, permission and classes posted. */
export async function downloadIndividualMonthlyPdf(opts: { college?: ReportCollege; report: IndividualReport; monthLabel: string; displayName: string; filename: string }): Promise<void> {
  const { report, monthLabel } = opts;
  const s = report.summary;
  const figures: [string, string | number][] = [
    ["Working Days", s.workingDays], ["Present", s.present], ["Waiting for HOD", s.pending], ["Absent (LOP)", s.absent], ["Half Day", s.halfDay], ["Late Arrivals", s.lateArrivals], ["On Duty", s.onDuty],
    ["Leave Taken (Days)", s.leaveTotal], ["LOP", s.lopDays], ["Permissions", s.permissions.approved], ["Permission Hours", hoursText(s.permissions.minutes)],
    ["Classes Conducted", s.classes.conducted], ["As Substitute", s.classes.substitute],
  ];
  const summary = `<table class="report" cellspacing="0" cellpadding="0" style="margin-bottom:8px"><thead><tr>${figures.map(([l]) => reportCell(l, { head: true })).join("")}</tr></thead>
    <tbody><tr>${figures.map(([, v]) => reportCell(v)).join("")}</tr></tbody></table>`;
  const widths = ["9%", "5%", "9%", "6%", "6%", "17%", "48%"];
  const rows = report.days.map((d) => {
    const note = [d.leave, ...d.permissions.map(permissionText)].filter(Boolean).join("; ");
    const status = d.status + (d.late ? " (Late)" : "");
    return `<tr>${reportCell(dmyOf(d.date))}${reportCell(d.weekday)}${reportCell(status)}${reportCell(d.checkIn || "-")}${reportCell(d.checkOut || "-")}${reportCell(note || "-", { left: true })}${reportCell(d.classes.length ? `${d.classes.length}: ${d.classes.map(classText).join("; ")}` : "-", { left: true })}</tr>`;
  }).join("");
  const days = `<table class="report" cellspacing="0" cellpadding="0"><colgroup>${widths.map((w) => `<col style="width:${w}">`).join("")}</colgroup>
    <thead><tr>${["Date", "Day", "Attendance", "In", "Out", "Leave / Permission", "Classes Posted"].map((h) => reportCell(h, { head: true })).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  const html = buildReportPdfHtml({
    college: opts.college,
    title: "FACULTY MONTHLY REPORT",
    subtitle: `${opts.displayName} - ${report.person.role}, ${report.person.department || "-"} - ${monthLabel}`,
    bodyHtml: `<style>table.report{font-size:7.5pt} table.report .fx{min-height:16px;padding:0 3px} table.report thead th{background:#eee}</style>${summary}${days}
      <p style="margin-top:6px;font-size:7pt">${escapeHtml("Classes are submitted student attendance posted by the person. Total Leave leaves out On Duty.")}</p>`,
    landscape: true,
  });
  await renderHtmlToPdf(html, opts.filename.endsWith(".pdf") ? opts.filename : `${opts.filename}.pdf`, { landscape: true, pageNumbers: true });
}
