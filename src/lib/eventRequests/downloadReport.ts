import ExcelJS from "exceljs";
import { escapeHtml } from "@/lib/timetable/facultyTimetablePdf";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { EXAM_HEADER_STYLE, examHeaderHTML } from "@/lib/pdf/examHeader";
import { dmy } from "@/lib/utils";
import {
  DEPARTMENT_SUMMARY_HEADERS, FACULTY_SUMMARY_HEADERS, REGISTER_HEADERS, departmentSummaryRows, facultySummaryRows, overviewLines, registerRows,
} from "./report";
import type { EventRequest } from "./types";

// Event Requests report, built in the browser from the requests the export route returned.
//   The caller picks the parts (`sections`): Event Register, Faculty-wise Summary, Department-wise Summary, Overview Totals.
//   Excel: one sheet per chosen part.  PDF: A4 landscape, one part per page-run.

export type ReportSection = "OVERVIEW" | "REGISTER" | "FACULTY" | "DEPARTMENT";

export const SECTION_LABELS: Record<ReportSection, string> = {
  REGISTER: "Event Register", FACULTY: "Faculty-wise Summary", DEPARTMENT: "Department-wise Summary", OVERVIEW: "Overview Totals",
};
export const SECTION_ORDER: ReportSection[] = ["REGISTER", "FACULTY", "DEPARTMENT", "OVERVIEW"];

export interface ReportMeta {
  college?: { name: string; logoUrl?: string }; scope: string; from: string; to: string; statusLabel: string;
  /** The parts to include; each is its own sheet (Excel) or starts its own page (PDF). */
  sections: ReportSection[];
}

const has = (m: ReportMeta, s: ReportSection) => m.sections.includes(s);

const period = (m: ReportMeta) => (m.from === m.to ? dmy(m.from) : `${dmy(m.from)} to ${dmy(m.to)}`);
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const DATE_COLUMNS = new Set(["From", "To", "Raised On"]);

/** One part -> named after it; several -> "Event-Report". */
export function reportFileName(m: ReportMeta, ext: "xlsx" | "pdf"): string {
  const parts = m.sections.filter((x) => x !== "OVERVIEW");
  const base = parts.length === 1 && m.sections.length === 1 ? SECTION_LABELS[parts[0]].replace(/ /g, "-") : "Event-Report";
  return `${base}_${m.from}_to_${m.to}.${ext}`;
}

export async function downloadEventReportXlsx(requests: readonly EventRequest[], meta: ReportMeta): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const thin = { style: "thin" as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  const addTable = (name: string, title: string, headers: string[], rows: (string | number)[][]) => {
    const sheet = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: meta.college ? 5 : 4 }] });
    const cols = headers.length;
    if (meta.college) {
      const c = sheet.addRow([meta.college.name.toUpperCase()]);
      c.font = { bold: true, size: 14 }; c.alignment = { horizontal: "center" };
      sheet.mergeCells(c.number, 1, c.number, cols);
    }
    const t = sheet.addRow([title]); t.font = { bold: true, size: 13 }; sheet.mergeCells(t.number, 1, t.number, cols);
    const s = sheet.addRow([`${meta.scope} | ${period(meta)} | ${meta.statusLabel}`]); sheet.mergeCells(s.number, 1, s.number, cols);
    sheet.addRow([]);
    const h = sheet.addRow(headers);
    h.font = { bold: true }; h.alignment = { vertical: "middle", wrapText: true };
    h.eachCell((c) => { c.border = border; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF7" } }; });
    for (const r of rows) {
      const row = sheet.addRow(r.map((v, i) => (typeof v === "string" && DATE_COLUMNS.has(headers[i]) ? dmy(v) : v)));
      row.alignment = { vertical: "top", wrapText: true };
      row.eachCell({ includeEmpty: true }, (c) => { c.border = border; });
    }
    headers.forEach((hd, i) => {
      const longest = Math.max(hd.length, ...rows.map((r) => String(r[i] ?? "").length));
      sheet.getColumn(i + 1).width = Math.min(Math.max(longest + 2, 8), 45);
    });
    return sheet;
  };

  if (has(meta, "OVERVIEW")) {
    const overview = wb.addWorksheet("Overview");
    if (meta.college) { const c = overview.addRow([meta.college.name.toUpperCase()]); c.font = { bold: true, size: 14 }; }
    overview.addRow(["Event Requests Report"]).font = { bold: true, size: 13 };
    overview.addRow([`${meta.scope} | ${period(meta)} | ${meta.statusLabel}`]);
    overview.addRow([]);
    for (const [label, n] of overviewLines(requests)) {
      const r = overview.addRow([label, n]);
      r.getCell(1).font = { bold: true }; r.eachCell((c) => { c.border = border; });
    }
    overview.getColumn(1).width = 36; overview.getColumn(2).width = 12;
  }

  if (has(meta, "REGISTER")) addTable("Event Register", "Event Register", REGISTER_HEADERS, registerRows(requests, todayIST()));
  if (has(meta, "FACULTY")) addTable("Faculty Summary", "Faculty-wise Summary", FACULTY_SUMMARY_HEADERS, facultySummaryRows(requests));
  if (has(meta, "DEPARTMENT")) addTable("Department Summary", "Department-wise Summary", DEPARTMENT_SUMMARY_HEADERS, departmentSummaryRows(requests));
  if (wb.worksheets.length === 0) throw new Error("Choose at least one part of the report.");

  const buffer = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url; link.download = reportFileName(meta, "xlsx");
  document.body.appendChild(link); link.click(); document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function downloadEventReportPdf(requests: readonly EventRequest[], meta: ReportMeta): Promise<void> {
  const cell = "border:1px solid #999;padding:4px;text-align:left;vertical-align:top";
  const table = (headers: string[], rows: (string | number)[][]) =>
    `<table style="width:100%;border-collapse:collapse;font-size:10px;margin-bottom:14px">
      <thead><tr>${headers.map((h) => `<th style="${cell};background:#e8eef7">${escapeHtml(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td style="${cell}">${escapeHtml(typeof v === "string" && DATE_COLUMNS.has(headers[i]) ? dmy(v) : String(v))}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>`;
  let first = true;
  // Each part after the first starts on a new page, so a long register never runs into the summaries.
  const heading = (t: string) => { const brk = first ? "" : "page-break-before:always;"; first = false; return `<h3 style="${brk}margin:10px 0 6px;font-size:13px">${escapeHtml(t)}</h3>`; };

  // The register is wide; the PDF keeps the columns people read on paper (the Excel has all of them).
  const keep = ["S.No", "Faculty", "Department", "Type of Event", "Type of Program", "Name of Event", "National / International", "From", "To", "Place", "Resource Persons", "Request Status", "Event Status"];
  const idx = keep.map((k) => REGISTER_HEADERS.indexOf(k));
  const register = registerRows(requests, todayIST()).map((r) => idx.map((i) => r[i]));
  const title = meta.sections.length === 1 && !has(meta, "OVERVIEW") ? SECTION_LABELS[meta.sections[0]] : "Event Requests Report";
  if (meta.sections.length === 0) throw new Error("Choose at least one part of the report.");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${meta.college ? `<style>${EXAM_HEADER_STYLE}</style>` : ""}</head>
    <body style="font-family:Arial,sans-serif;padding:20px;width:297mm;box-sizing:border-box;color:#111">
      ${meta.college ? examHeaderHTML({ college: meta.college, title }) : `<h2 style="margin:0">${title}</h2>`}
      <p style="margin:4px 0 10px;color:#555;font-size:12px">${escapeHtml(`${meta.scope} | ${period(meta)} | ${meta.statusLabel}`)}</p>
      ${has(meta, "OVERVIEW") ? `${heading("Overview")}<div style="display:flex;gap:8px;margin-bottom:6px">${overviewLines(requests).map(([l, n]) =>
        `<div style="flex:1;min-width:0;border:1px solid #999;padding:6px;text-align:center"><div style="font-size:16px;font-weight:bold">${n}</div><div style="font-size:9px">${escapeHtml(l)}</div></div>`).join("")}</div>` : ""}
      ${has(meta, "REGISTER") ? `${heading("Event Register")}${table(keep, register)}` : ""}
      ${has(meta, "FACULTY") ? `${heading("Faculty-wise Summary")}${table(FACULTY_SUMMARY_HEADERS, facultySummaryRows(requests))}` : ""}
      ${has(meta, "DEPARTMENT") ? `${heading("Department-wise Summary")}${table(DEPARTMENT_SUMMARY_HEADERS, departmentSummaryRows(requests))}` : ""}
    </body></html>`;
  await renderHtmlToPdf(html, reportFileName(meta, "pdf"), { landscape: true, pageNumbers: true });
}
