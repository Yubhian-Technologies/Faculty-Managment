// Structured faculty export (Excel) - the field picker's selection laid out as a
// workbook instead of one flat CSV row per person:
//
// - "Faculty" sheet: one row per faculty member, one column per selected plain
//   field (labels exactly as EXPORT_FIELDS), under a band row naming each
//   profile module. Values are typed: dates are real dates, counts / years /
//   salaries are numbers, and IDs / phones / Aadhar / account numbers are text
//   (so Excel never turns them into 7.01E+09 or drops a leading zero).
// - One sheet per selected repeating field (UG Details, Academic Experience,
//   FDPs ...): one row per ENTRY, one column per sub-field (exactly the
//   group's subFieldLabels), led by Employee ID + Full Name (as per SSC) + S.No.
//   The Faculty sheet's cell for that field is the entry count, linked to the
//   person's first row on that sheet (and Employee ID links back).
// - Additional Phone Numbers stay on the Faculty sheet (number + label, one per
//   line) - they belong next to Mobile No and have no other sub-fields.
//
// Entry values come from buildGroupEntries / buildRow (exportFacultyCsv.ts), the
// same flattening the CSV export and Profile Completion use. Nothing here reads
// or writes Firestore.

import type { Workbook, Worksheet, Cell } from "exceljs";
import { EXPORT_FIELDS, EXPORT_MODULE_LABELS, type ExportField, type ExportGroupField, type ExportModuleKey } from "@/lib/faculty/csvColumns";
import { buildGroupEntries, buildRow } from "@/lib/faculty/exportFacultyCsv";
import { FACULTY_STATUS_LABELS, type FacultyMember, type FacultyStatus } from "@/types";
import { toDateInputValue } from "@/lib/utils";

// ─── Model ─────────────────────────────────────────────────────────────────

export type ColumnKind = "text" | "number" | "money" | "date" | "link";

export type CellValue =
  | string
  | number
  | Date
  | { text: string; sheet: string; row: number } // a link to a row of another sheet
  | null;

export interface SheetModel {
  /** Excel sheet name (<= 31 characters, no : \ / ? * [ ]). */
  name: string;
  /** Row 1: a merged title (group sheets) or module bands (Faculty sheet). */
  bands: { label: string; from: number; to: number; module?: ExportModuleKey }[];
  /** Row 2: column headers - field / sub-field labels, never renamed. */
  headers: string[];
  kinds: ColumnKind[];
  /** Columns whose values hold several lines (wrapped). */
  multiline: boolean[];
  /** Data rows, starting at sheet row 3. */
  rows: CellValue[][];
  /** Per data row: shaded band (alternates per faculty member). */
  shaded: boolean[];
  /** Leading columns kept in view while scrolling sideways. */
  frozenCols: number;
}

export const FIRST_DATA_ROW = 3;
export const MAIN_SHEET_NAME = "Faculty";
const MAX_CELL_TEXT = 32767; // Excel's own per-cell limit

// Plain fields that are numbers / money / dates. Everything else is text.
const NUMBER_KEYS = new Set([
  "totalYearsOfExperience", "internalExperience", "externalExperience", "weightKg", "numberOfChildren",
  "examScore", "qualifiedYear",
  "publicationsFirstOrCorrespondingAuthor", "publicationsQ1OrHighImpact", "sciScopusCount", "wosCount",
  "conferencePapersCount", "bookChaptersCount", "reviewPublicationsCount", "totalPublications",
  "totalCitations", "hIndex", "i10Index",
]);
const MONEY_KEYS = new Set(["monthlySalary", "grossAnnualCTC", "fundingConsultancyRevenueGeneration"]);
const DATE_KEYS = new Set(["joiningDate", "dateOfBirth"]);
const MULTILINE_KEYS = new Set(["temporaryAddress", "permanentAddress", "currentTeachingSummary", "additionalPhones", "otherInformation", "bankOtherDetails"]);

// Repeating-field sub-fields, by their (fixed) label.
const NUMBER_SUBFIELDS = new Set([
  "Percentage / CGPA", "Year of Passing", "Year of Registration", "Year of Award", "Exam Score", "Qualified Year",
  "Year", "Weekly Credit Hours", "Number of Weeks", "Total Count", "Internal Count", "External Count", "Number of Resource Persons",
]);
const MONEY_SUBFIELDS = new Set(["Joining Salary", "Leaving Salary"]);
const DATE_SUBFIELDS = new Set(["From Date", "To Date", "Date", "Date of Award", "Member Since", "Valid From", "Valid To"]);
// Sub-fields that list several people / items in one value: one per line.
const SUBFIELD_LINE_SPLIT: Record<string, RegExp> = {
  "Resource Persons - Details": /;\s*(?=\d+\.\s)/,
  "Co-Conducting Faculty": /,\s*(?=\d+\.\s)/,
  "Beneficiaries": /;\s+/,
};
const LONG_TEXT_SUBFIELDS = new Set([
  "Title of the Program", "Remark", "Other Details", "Description", "Facility Details", "Outcomes", "Title", "Co-Authors",
  "Title of the Ph.D Thesis", "Title of the Postdoc Thesis", "Academic Roles/Responsibilities", "Industry Roles/Responsibilities",
  "Research Roles/Responsibilities", "Title of Award", "Institution Name", "College Name", "School Name",
]);

// A sheet name for each repeating field: its label when Excel allows it, else a close, readable form.
const SHEET_NAME_OVERRIDES: Record<string, string> = {
  fdpsWorkshopsMoocsCertificationsGroup: "FDPs, Workshops, MOOCs & Certs",
  intermediateDiplomaIti: "Intermediate - Diploma - ITI",
};

export function sheetNameFor(field: ExportGroupField): string {
  const name = SHEET_NAME_OVERRIDES[field.key] ?? field.label.replace(/[:\\/?*[\]]/g, "-").replace(/\s+/g, " ").trim();
  return name.slice(0, 31);
}

const NUMERIC = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function clean(raw: string): string {
  // Trailing spaces / stray line breaks typed into a box, and Windows line endings.
  return raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").trim().slice(0, MAX_CELL_TEXT);
}

/** One raw string value -> a typed cell. Anything that doesn't read cleanly as its kind stays text. */
export function toCell(raw: string | undefined, kind: Exclude<ColumnKind, "link">): CellValue {
  const v = clean(raw ?? "");
  if (!v) return null;
  if ((kind === "number" || kind === "money") && NUMERIC.test(v)) return Number(v);
  if (kind === "date") {
    const m = ISO_DATE.exec(v);
    if (m) {
      const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      if (d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])) return d;
    }
  }
  return v;
}

function scalarKind(key: string): Exclude<ColumnKind, "link"> {
  if (DATE_KEYS.has(key)) return "date";
  if (MONEY_KEYS.has(key)) return "money";
  if (NUMBER_KEYS.has(key)) return "number";
  return "text";
}

function subfieldKind(label: string): Exclude<ColumnKind, "link"> {
  if (DATE_SUBFIELDS.has(label)) return "date";
  if (MONEY_SUBFIELDS.has(label)) return "money";
  if (NUMBER_SUBFIELDS.has(label)) return "number";
  return "text";
}

function phoneLines(entries: string[][]): string {
  return entries
    .map(([label, number]) => {
      const n = clean(number ?? ""), l = clean(label ?? "");
      return n && l ? `${n} (${l})` : n || l;
    })
    .filter(Boolean)
    .join("\n");
}

function scalarValue(field: ExportField, row: Record<string, string>): string {
  const v = row[field.key] ?? "";
  if (field.key === "status") return FACULTY_STATUS_LABELS[v as FacultyStatus] ?? v;
  if (field.key === "currentTeachingSummary") return v.split(/;\s*/).filter(Boolean).join("\n");
  return v;
}

/**
 * The workbook for `faculty` and the selected field keys: the Faculty sheet
 * first, then one sheet per selected repeating field (in EXPORT_FIELDS order).
 * Additional Phone Numbers is the one repeating field kept on the Faculty sheet.
 */
export function buildFacultyWorkbookModel(
  faculty: FacultyMember[],
  teachingSummaries: Record<string, string>,
  selectedFieldKeys: string[],
): SheetModel[] {
  const selected = new Set(selectedFieldKeys);
  const fields = EXPORT_FIELDS.filter((f) => selected.has(f.key));
  const onMain = (f: ExportField) => f.kind === "scalar" || f.key === "additionalPhones";
  const groupFields = fields.filter((f): f is ExportGroupField => !onMain(f));

  const people = faculty.map((f) => ({
    row: buildRow(f, teachingSummaries[f.id] ?? ""),
    groups: buildGroupEntries(f),
  }));

  // Each repeating field's sheet, built first so the Faculty sheet can link to each person's first row there.
  const sheetNames = new Map<string, string>();
  const used = new Set([MAIN_SHEET_NAME.toLowerCase()]);
  for (const f of groupFields) {
    let name = sheetNameFor(f), n = 2;
    while (used.has(name.toLowerCase())) name = `${sheetNameFor(f).slice(0, 28)} ${n++}`;
    used.add(name.toLowerCase());
    sheetNames.set(f.key, name);
  }

  // A person's own Faculty-sheet row, for the link back from a group sheet.
  const mainRowOf = (i: number) => FIRST_DATA_ROW + i;
  const firstEntryRow = new Map<string, number[]>(); // field key -> per person (0 = no entries)

  const groupSheets: SheetModel[] = groupFields.map((field) => {
    const name = sheetNames.get(field.key)!;
    const labels = field.subFieldLabels;
    const kinds = labels.map(subfieldKind);
    const rows: CellValue[][] = [];
    const shaded: boolean[] = [];
    const starts: number[] = [];
    let block = 0; // people with entries so far - shading alternates per person, not per row
    people.forEach((p, i) => {
      const entries = p.groups[field.key] ?? [];
      starts.push(entries.length > 0 ? FIRST_DATA_ROW + rows.length : 0);
      const shade = entries.length > 0 && block++ % 2 === 1;
      entries.forEach((cells, n) => {
        rows.push([
          n === 0 ? { text: clean(p.row.employeeId) || "-", sheet: MAIN_SHEET_NAME, row: mainRowOf(i) } : clean(p.row.employeeId) || null,
          clean(p.row.legalName) || null,
          n + 1,
          ...labels.map((label, c) => {
            const split = SUBFIELD_LINE_SPLIT[label];
            const raw = cells[c] ?? "";
            return toCell(split ? raw.split(split).map((x) => x.trim()).filter(Boolean).join("\n") : raw, kinds[c]);
          }),
        ]);
        shaded.push(shade);
      });
    });
    firstEntryRow.set(field.key, starts);
    return {
      name,
      bands: [{ label: field.label, from: 0, to: labels.length + 2 }],
      headers: ["Employee ID", "Full Name (as per SSC)", "S.No", ...labels],
      kinds: ["link", "text", "number", ...kinds],
      multiline: [false, false, false, ...labels.map((l) => !!SUBFIELD_LINE_SPLIT[l] || LONG_TEXT_SUBFIELDS.has(l))],
      rows,
      shaded,
      frozenCols: 3,
    };
  });

  // The Faculty sheet: plain fields + each repeating field's entry count (linked).
  const mainColumns = fields.filter((f) => onMain(f) || sheetNames.has(f.key));
  const bands: SheetModel["bands"] = [];
  mainColumns.forEach((f, c) => {
    const last = bands[bands.length - 1];
    if (last && last.module === f.module) last.to = c;
    else bands.push({ label: EXPORT_MODULE_LABELS[f.module], from: c, to: c, module: f.module });
  });
  const kinds: ColumnKind[] = mainColumns.map((f) => (onMain(f) ? (f.kind === "scalar" ? scalarKind(f.key) : "text") : "link"));
  const rows: CellValue[][] = people.map((p, i) =>
    mainColumns.map((f, c): CellValue => {
      if (f.key === "additionalPhones") return toCell(phoneLines(p.groups.additionalPhones ?? []), "text");
      if (f.kind === "scalar") return toCell(scalarValue(f, p.row), kinds[c] as Exclude<ColumnKind, "link">);
      const count = (p.groups[f.key] ?? []).length;
      const start = firstEntryRow.get(f.key)?.[i] ?? 0;
      return count > 0 && start > 0
        ? { text: `${count} ${count === 1 ? "entry" : "entries"}`, sheet: sheetNames.get(f.key)!, row: start }
        : null;
    })
  );
  // Employee ID and Full Name (as per SSC) are the first two fields of EXPORT_FIELDS - keep whichever were picked in view.
  const frozenCols = mainColumns.slice(0, 2).filter((f) => f.key === "employeeId" || f.key === "legalName").length;

  const main: SheetModel = {
    name: MAIN_SHEET_NAME,
    bands,
    headers: mainColumns.map((f) => f.label),
    kinds,
    multiline: mainColumns.map((f) => MULTILINE_KEYS.has(f.key)),
    rows,
    shaded: rows.map((_, i) => i % 2 === 1),
    frozenCols,
  };
  return [main, ...groupSheets];
}

// ─── Rendering (exceljs) ───────────────────────────────────────────────────

const HEADER_FILL = "FF1F4E79";
const TITLE_FILL = "FFDDEBF7";
const SHADE_FILL = "FFF5F8FC";
const BORDER = { style: "thin" as const, color: { argb: "FFD0D7E2" } };
const BORDERS = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
// One soft tint per profile module, so the Faculty sheet's bands read apart at a glance.
const MODULE_FILLS: Partial<Record<ExportModuleKey, string>> = {
  core: "FFDDEBF7", personal: "FFE2EFDA", qualification: "FFFFF2CC", experience: "FFFCE4D6",
  research: "FFE4DFEC", mentorship: "FFDDEBF7", financial: "FFE2EFDA", others: "FFFFF2CC", "teaching-load": "FFFCE4D6",
};
const MIN_WIDTH = 9;
const MAX_WIDTH = 48;
// Excel draws the filter arrow over the right ~16px of every header cell - a header needs room beside its text.
const FILTER_BUTTON = 4;
const HEADER_WRAP_AT = 22; // a longer header wraps onto a second / third line instead of widening the column
const HEADER_ROW_HEIGHT = 46; // three wrapped lines

// How wide a string draws, in Excel column-width units (one unit = the width of a "0" in the default font).
// Counting characters under-sizes columns: capitals (the names here are mostly UPPER CASE) and bold text draw
// wider than a digit, so the end of the value or header was clipped.
export function visualWidth(text: string, bold = false): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 0.45;
    else if (/[MW@%]/.test(ch)) w += 1.55;
    else if (/[A-Z]/.test(ch)) w += 1.3;
    else if (/[0-9]/.test(ch)) w += 1.05;
    else if (/[a-z]/.test(ch)) w += /[ilj.,:;'|!1()\[\]\/-]/.test(ch) ? 0.55 : /[mw]/.test(ch) ? 1.35 : 1.0;
    else if (/[.,:;'|!()\[\]\/-]/.test(ch)) w += 0.6;
    else w += ch.charCodeAt(0) > 0x2e80 ? 2.1 : 1.15; // CJK / wide, accented and symbol characters
  }
  return bold ? w * 1.12 : w;
}

function textOf(v: CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return "00-00-0000";
  if (typeof v === "object") return v.text;
  return String(v);
}

function sheetLink(sheet: string, row: number): string {
  return `#'${sheet.replace(/'/g, "''")}'!A${row}`;
}

function styleHeader(cell: Cell) {
  cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
  cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  cell.border = BORDERS;
}

function renderSheet(wb: Workbook, model: SheetModel): Worksheet {
  const isMain = model.name === MAIN_SHEET_NAME;
  const ws = wb.addWorksheet(model.name, {
    views: [{ state: "frozen", xSplit: model.frozenCols, ySplit: 2 }],
  });
  const colCount = Math.max(model.headers.length, 1);

  // Row 1: module bands (Faculty) / the field's own label (repeating-field sheets).
  // Not merged: a merged cell that crosses the frozen columns is repainted badly by Excel when you scroll
  // sideways (headers drawn blank). The label sits in the band's first cell and is centred across the band
  // (Faculty) or runs on along it (repeating-field sheets); every cell of the band carries the fill.
  const bandRow = ws.getRow(1);
  bandRow.height = 22;
  for (const b of model.bands) {
    const fill = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: (b.module && MODULE_FILLS[b.module]) || TITLE_FILL } };
    for (let c = b.from; c <= b.to; c++) {
      const cell = bandRow.getCell(c + 1);
      if (c === b.from) cell.value = b.label;
      cell.font = { bold: true, size: isMain ? 10 : 12, color: { argb: "FF1F3864" } };
      cell.fill = fill;
      cell.alignment = { vertical: "middle", horizontal: isMain ? "centerContinuous" : "left", indent: !isMain && c === b.from ? 1 : 0 };
      cell.border = BORDERS;
    }
  }

  // Row 2: headers.
  const headerRow = ws.getRow(2);
  headerRow.height = HEADER_ROW_HEIGHT;
  model.headers.forEach((h, c) => {
    const cell = headerRow.getCell(c + 1);
    cell.value = h;
    styleHeader(cell);
  });

  // Data.
  model.rows.forEach((values, r) => {
    const row = ws.getRow(FIRST_DATA_ROW + r);
    values.forEach((v, c) => {
      const cell = row.getCell(c + 1);
      const kind = model.kinds[c];
      if (v != null && typeof v === "object" && !(v instanceof Date)) {
        cell.value = { text: v.text, hyperlink: sheetLink(v.sheet, v.row) };
        cell.font = { color: { argb: "FF0563C1" }, underline: true, size: 10 };
      } else {
        cell.value = v;
        cell.font = { size: 10 };
      }
      if (kind === "date") cell.numFmt = "dd-mm-yyyy";
      else if (kind === "money") cell.numFmt = "#,##0";
      else if (kind === "text" || kind === "link") cell.numFmt = "@";
      const numeric = typeof v === "number" || v instanceof Date;
      cell.alignment = {
        vertical: "top",
        horizontal: numeric ? (kind === "date" ? "center" : "right") : "left",
        wrapText: model.multiline[c] || (kind !== "date" && visualWidth(textOf(v)) + 2 > MAX_WIDTH),
      };
      cell.border = BORDERS;
      if (model.shaded[r]) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SHADE_FILL } };
    });
  });

  // Widths from what is drawn: the widest line of any value, and the header (bold, with room for the filter
  // arrow; a long header wraps rather than widening the column, but never splits inside a word).
  for (let c = 0; c < colCount; c++) {
    const header = model.headers[c] ?? "";
    const headerWord = Math.max(...header.split(/\s+/).map((w) => visualWidth(w, true)), 0);
    let longest = 0;
    for (const values of model.rows) {
      const kind = model.kinds[c];
      const t = kind === "date" && values[c] != null ? "00-00-0000" : textOf(values[c] ?? null);
      for (const line of t.split("\n")) longest = Math.max(longest, visualWidth(line) + 2);
    }
    const headerWidth = Math.max(Math.min(visualWidth(header, true), HEADER_WRAP_AT), headerWord) + FILTER_BUTTON;
    ws.getColumn(c + 1).width = Math.ceil(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest, headerWidth)));
  }

  if (model.headers.length > 0) {
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: colCount } };
  }
  return ws;
}

/** Renders the model into a new exceljs Workbook (exceljs passed in: the browser and Node load it differently). */
export function renderFacultyWorkbook(ExcelJS: { Workbook: new () => Workbook }, sheets: SheetModel[]): Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Vishnu People";
  wb.created = new Date();
  for (const sheet of sheets) renderSheet(wb, sheet);
  return wb;
}

/** Builds and downloads faculty_export_<date>.xlsx in the browser. */
export async function exportFacultyXlsx(
  faculty: FacultyMember[],
  teachingSummaries: Record<string, string>,
  selectedFieldKeys: string[],
): Promise<void> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = renderFacultyWorkbook(ExcelJS, buildFacultyWorkbookModel(faculty, teachingSummaries, selectedFieldKeys));
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `faculty_export_${toDateInputValue(new Date())}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
