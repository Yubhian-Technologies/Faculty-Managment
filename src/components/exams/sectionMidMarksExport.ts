import ExcelJS from "exceljs";
import { renderHtmlToPdf, renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildReportPdfHtml, reportCell, type ReportCollege } from "@/lib/timetable/reportPdf";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { dmy } from "@/lib/utils";
import type { SectionMidReport } from "@/lib/midMarks/sectionReport";
import { programmeShort, semesterInYear } from "@/lib/college/academicCalendar";
import { subjectColumnSpans } from "@/lib/subjects/subjectOrder";

// A section's frozen Mid marks as the college's template: SL NO | REGISTRATION NUMBER | NAME OF THE STUDENT | SUBJ1 |
// SUBJ2 ... - a header row of subject codes and a "Max Marks" row under it, the college / Mid / class header above,
// the subject key and the signature line below. Excel (exceljs) and PDF (the shared report letterhead).

export interface SectionMidReportView extends SectionMidReport {
  courseName: string; year: number | null; semester: number | null; department: string; sectionName: string; midNumber: number;
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
export const reportTitle = (r: SectionMidReportView) => `MID-${r.midNumber} EXAMINATION MARKS`;
/** "I B.Tech I Sem · CE CIVIL ENGINEERING" (the semester is the one within the year). */
export const classLine = (r: Pick<SectionMidReportView, "courseName" | "year" | "semester" | "department" | "sectionName">) =>
  [
    [r.year ? ROMAN[r.year] ?? r.year : "", programmeShort(r.courseName), r.semester ? `${ROMAN[semesterInYear(r.semester)]} Sem` : ""].filter(Boolean).join(" "),
    [r.sectionName, r.department].filter(Boolean).join(" "),
  ].filter(Boolean).join(" · ");
// Downloads print the department on its own line above the title, so the class line under it leaves it out.
export const downloadClassLine = (r: SectionMidReportView) => classLine({ ...r, department: "" });
const cellText = (v: number | "AB" | null | undefined) => (v == null ? "-" : String(v));
const fileBase = (r: SectionMidReportView) => `Mid${r.midNumber}_Marks_${r.department}_${r.year ?? ""}_${r.sectionName}`.replace(/[^\w-]+/g, "_");

/** One workbook, a sheet per class. */
export async function downloadSectionMidXlsx(reports: SectionMidReportView[], collegeName: string) {
  const wb = new ExcelJS.Workbook();
  const used = new Set<string>();
  for (const r of reports) addClassSheet(wb, r, collegeName, sheetName(r, used));
  const buffer = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${reportsFileBase(reports)}.xlsx`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Excel sheet names: 31 characters at most, no []:*?/\ and no two alike (whatever the case).
function sheetName(r: SectionMidReportView, used: Set<string>): string {
  const base = `Mid-${r.midNumber} ${r.year ? `${ROMAN[r.year] ?? r.year} ` : ""}${r.sectionName}`.replace(/[\[\]:*?/\\]/g, "-").slice(0, 31);
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  used.add(name.toLowerCase());
  return name;
}
const reportsFileBase = (reports: SectionMidReportView[]) => (reports.length === 1 ? fileBase(reports[0]) : `Mid${reports[0].midNumber}_Marks_${reports.length}_classes`);

function addClassSheet(wb: ExcelJS.Workbook, r: SectionMidReportView, collegeName: string, name: string) {
  const ws = wb.addWorksheet(name);
  const cols = 3 + r.subjects.length;
  const thin = { style: "thin" as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const title = (text: string, size: number, bold = true) => {
    const row = ws.addRow([text]);
    row.font = { bold, size, name: "Arial" };
    row.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    ws.mergeCells(row.number, 1, row.number, cols);
  };
  if (collegeName) title(collegeName.toUpperCase(), 14);
  if (r.department) title(r.department.toUpperCase(), 12);
  title(reportTitle(r), 12);
  title(downloadClassLine(r), 11, false);
  ws.addRow([]);
  const spans = subjectColumnSpans(r.subjects, (s) => s);
  const band = ws.addRow(["SL NO", "REGISTRATION NUMBER", "NAME OF THE STUDENT", ...spans.flatMap((b) => [b.label.toUpperCase(), ...Array(b.count - 1).fill("")])]);
  const head = ws.addRow(["", "", "", ...r.subjects.map((s) => s.code)]);
  const max = ws.addRow(["", "", "", ...r.subjects.map((s) => `Max ${s.max}`)]);
  for (let c = 1; c <= 3; c++) ws.mergeCells(band.number, c, max.number, c);
  let first = 4;
  for (const b of spans) {
    if (b.count > 1) ws.mergeCells(band.number, first, band.number, first + b.count - 1);
    first += b.count;
  }
  for (const row of [band, head, max]) row.eachCell({ includeEmpty: true }, (c) => {
    c.font = { bold: row !== max, name: "Arial", size: row === max ? 9 : 10 };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = border;
  });
  for (const s of r.students) {
    const row = ws.addRow([s.sl, s.rollNumber, s.name, ...r.subjects.map((x) => s.marks[x.subjectId] ?? "-")]);
    row.eachCell({ includeEmpty: true }, (c, i) => {
      c.border = border;
      c.font = { name: "Arial", size: 10, ...(c.value === "AB" ? { bold: true } : {}) };
      c.alignment = { horizontal: i === 3 ? "left" : "center", vertical: "middle" };
    });
  }
  ws.addRow([]);
  const keyHead = ws.addRow(["", "SUBJECT CODE", "SUBJECT NAME", "FACULTY"]);
  keyHead.font = { bold: true, name: "Arial", size: 10 };
  for (const s of r.subjects) ws.addRow(["", s.code, s.name, s.facultyName]).font = { name: "Arial", size: 10 };
  if (r.pending.length) ws.addRow(["", `Not frozen yet (not shown): ${r.pending.map((p) => p.code).join(", ")}`]).font = { italic: true, name: "Arial", size: 9 };
  ws.addRow([]); ws.addRow([]);
  const sign = ws.addRow(["", "Class In-charge", "", "HOD", ...Array(Math.max(0, cols - 4)).fill(""), "Principal"].slice(0, Math.max(cols, 5)));
  sign.font = { bold: true, name: "Arial", size: 10 };
  ws.getColumn(1).width = 7; ws.getColumn(2).width = 20; ws.getColumn(3).width = 32;
  for (let i = 4; i <= cols; i++) ws.getColumn(i).width = Math.max(10, Math.min(16, (r.subjects[i - 4]?.code.length ?? 8) + 3));
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: max.number }];
  ws.pageSetup = { orientation: cols > 10 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  ws.pageSetup.printTitlesRow = `${band.number}:${max.number}`;
}

export function sectionMidHtml(r: SectionMidReportView, college: ReportCollege | undefined): string {
  const e = (v: unknown) => escapeHtml(String(v ?? ""));
  const n = r.subjects.length;
  const subW = n ? Math.min(11, 62 / n) : 0;
  const nameW = 100 - 6 - 15 - subW * n;
  // One header row (the PDF repeats it on every page a long table continues onto): each subject's code with its max
  // marks under it, set small so a 10-character code (UG26BS1T10) stays on one line.
  const th = (html: string, size = "9pt") => `<th class="cell"><div class="fx" style="font-size:${size}">${html}</div></th>`;
  // The block name sits inside each subject's cell: the PDF repeats only one header row on a continuation page.
  const blockOf = subjectColumnSpans(r.subjects, (s) => s).flatMap((b) => Array<string>(b.count).fill(b.label));
  const head = `<tr>${th("SL NO")}${th("REGISTRATION NUMBER")}${th("NAME OF THE STUDENT")}${r.subjects.map((s) =>
    th(`<span style="display:block;font-weight:400;font-size:6pt">${e(blockOf.shift())}</span>${e(s.code)}<span style="display:block;font-weight:400;font-size:7pt">Max ${e(s.max)}</span>`, n > 6 ? "6.5pt" : "7.5pt")).join("")}</tr>`;
  const body = r.students.map((s) => `<tr>${reportCell(String(s.sl))}${reportCell(s.rollNumber)}${reportCell(s.name, { left: true })}${r.subjects.map((x) => {
    const v = s.marks[x.subjectId];
    return v === "AB" ? `<td class="cell"><div class="fx"><b>AB</b></div></td>` : reportCell(cellText(v));
  }).join("")}</tr>`).join("");
  const marks = `<table class="report" cellspacing="0" cellpadding="0"><colgroup><col style="width:6%"><col style="width:15%"><col style="width:${nameW}%">${r.subjects.map(() => `<col style="width:${subW}%">`).join("")}</colgroup>
    <thead>${head}</thead><tbody>${body}</tbody></table>`;
  const key = `<table class="report" cellspacing="0" cellpadding="0"><colgroup><col style="width:20%"><col style="width:50%"><col style="width:30%"></colgroup>
    <thead><tr>${reportCell("Subject Code", { head: true })}${reportCell("Subject Name", { head: true })}${reportCell("Faculty", { head: true })}</tr></thead>
    <tbody>${r.subjects.map((s) => `<tr>${reportCell(s.code)}${reportCell(s.name, { left: true })}${reportCell(s.facultyName, { left: true })}</tr>`).join("")}</tbody></table>`;
  const pending = r.pending.length ? `<div style="font-size:8.5pt;margin-top:4px;font-style:italic">Not frozen yet (not shown): ${e(r.pending.map((p) => p.code).join(", "))}</div>` : "";
  const bodyHtml = `${marks}
    <div style="font-size:8.5pt;margin-top:3px">AB = absent. - = no mark on the frozen sheet.</div>
    <div class="section" style="margin-top:12px"><div class="section-title" style="font-size:10pt;font-weight:700;margin-bottom:4px">Subjects</div>${key}${pending}</div>
    <div class="section" style="margin-top:36px;display:flex;justify-content:space-between;font-size:9.5pt;font-weight:700"><span>Class In-charge</span><span>HOD</span><span>Principal</span></div>
    <div style="margin-top:10px;font-size:8pt;color:#444">Printed on ${e(dmy(new Date().toISOString().slice(0, 10)))}</div>`;
  return buildReportPdfHtml({ college, overTitle: r.department.toUpperCase(), title: reportTitle(r), subtitle: downloadClassLine(r), bodyHtml });
}

/** One PDF; every class starts on a new page. */
export async function downloadSectionMidPdf(reports: SectionMidReportView[], college: ReportCollege | undefined) {
  const name = `${reportsFileBase(reports)}.pdf`;
  if (reports.length === 1) await renderHtmlToPdf(sectionMidHtml(reports[0], college), name);
  else await renderMultiHtmlToPdf(reports.map((r) => sectionMidHtml(r, college)), name);
}
