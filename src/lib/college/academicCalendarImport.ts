// Import of the printed academic calendar from a sheet (Excel / CSV): one row per calendar line -
//   Semester | Description | From | To | Duration (ignored)
// A single-day line (Commencement ...) may carry its date in To with From blank, as the university's own sheet does.
// Two layouts are read: that flat table (any sheet of the workbook), or the printed layout - a heading such as
// "I B.Tech. I Semester (2026 Admitted Batch)" followed by Description | From | To rows.
// Pure: reads the rows, says what each semester would get and what is wrong; the editor puts the rows on screen and
// nothing is saved until the person presses Save Calendar.

import { MAX_ROWS, calendarWindow, isDate, semestersOfYear, type CalendarKind, type CalendarRow } from "@/lib/college/academicCalendar";

export const IMPORT_HEADERS = ["Semester", "Description", "From", "To"] as const;

export interface ImportProblem { rowNumber: number; message: string }
export interface ImportedSemester { semester: number; rows: Omit<CalendarRow, "id">[] }
export interface CalendarImport { semesters: ImportedSemester[]; problems: ImportProblem[] }

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The calendar line's kind from its wording ("I Mid Examinations" -> MID_EXAM); anything unknown is OTHER. */
export function kindOfDescription(description: string): CalendarKind {
  const d = description.toLowerCase();
  if (/\bmid\b/.test(d)) return "MID_EXAM";
  if (/prepar|practical/.test(d)) return "PREP_PRACTICAL";
  if (/\bend\b.*exam|exam.*\bend\b|semester end exam/.test(d)) return "END_EXAM";
  if (/holiday|vacation|break|dasara|dussehra|sankranti|diwali|pongal/.test(d)) return "HOLIDAYS";
  if (/project/.test(d)) return "PROJECT";
  if (/commence|reopen|re-open/.test(d)) return "COMMENCEMENT";
  if (/instruction|class work|classwork|teaching/.test(d)) return "INSTRUCTION";
  return "OTHER";
}

/** DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or YYYY-MM-DD (what a date cell comes in as) -> YYYY-MM-DD, or null. */
export function readCalendarDate(raw: string): string | null {
  const t = raw.trim();
  // An Excel date that arrived as its day number (46258 = 24/08/2026).
  if (/^\d{5}$/.test(t) && +t >= 30000 && +t <= 70000) return new Date(Date.UTC(1899, 11, 30) + +t * 86400000).toISOString().slice(0, 10);
  let y: number, m: number, d: number;
  let hit = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (hit) { y = +hit[1]; m = +hit[2]; d = +hit[3]; }
  else if ((hit = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) { d = +hit[1]; m = +hit[2]; y = +hit[3]; }
  else return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isDate(iso) ? iso : null;
}

/**
 * The semester a cell names for a year of study: "1" / "I" = the first semester of the year, "2" / "II" = the second,
 * or the college's own number ("3" / "4" for the second year). null = not one of this year's two.
 */
export function readSemesterCell(raw: string, year: number): number | null {
  const [first, second] = semestersOfYear(year);
  // "1", "I", "I Semester", "Semester 2", "1st Sem", "Sem-II" ...
  const t = raw.trim().toUpperCase().replace(/SEMESTER|SEMS?\b\.?/g, " ").replace(/(\d)(ST|ND|RD|TH)\b/, "$1").replace(/[-:.]/g, " ").trim();
  if (t === "I" || t === "1") return first;
  if (t === "II" || t === "2") return second;
  const n = Number(t);
  return n === first || n === second ? n : null;
}

interface Cols { desc: number; from: number; to: number }
type Collector = { bySem: Map<number, Omit<CalendarRow, "id">[]>; problems: ImportProblem[]; window: { min: string; max: string } | null };

/** One calendar line -> a row of the semester, or a problem. A date in To with From blank is a single-day line. */
function collectLine(cells: string[], c: Cols, semester: number, rowNumber: number, into: Collector): void {
  const description = (cells[c.desc] ?? "").trim();
  if (!description) { into.problems.push({ rowNumber, message: "Description is missing." }); return; }
  const fromRaw = (cells[c.from] ?? "").trim();
  const toRaw = c.to >= 0 ? (cells[c.to] ?? "").trim() : "";
  let from = fromRaw ? readCalendarDate(fromRaw) : "";
  let to = toRaw ? readCalendarDate(toRaw) : "";
  if (fromRaw && from === null) { into.problems.push({ rowNumber, message: `From "${fromRaw}" is not a date (use DD/MM/YYYY).` }); return; }
  if (toRaw && to === null) { into.problems.push({ rowNumber, message: `To "${toRaw}" is not a date (use DD/MM/YYYY).` }); return; }
  if (!from && !to) { into.problems.push({ rowNumber, message: "The line has no date." }); return; }
  if (!from && to) { from = to; to = ""; } // a single day, written in the To column
  if (from && to && to < from) { into.problems.push({ rowNumber, message: "To is before From." }); return; }
  for (const d of [from, to]) {
    if (d && into.window && (d < into.window.min || d > into.window.max)) {
      into.problems.push({ rowNumber, message: `${d.split("-").reverse().join("/")} is outside the academic year.` });
      return;
    }
  }
  const list = into.bySem.get(semester) ?? [];
  list.push({ kind: kindOfDescription(description), description: description.slice(0, 120), from: from ?? "", to: to ?? "" });
  into.bySem.set(semester, list);
}

function finish(into: Collector): CalendarImport {
  for (const [sem, rows] of into.bySem) if (rows.length > MAX_ROWS) into.problems.push({ rowNumber: 0, message: `Semester ${sem} has ${rows.length} rows; at most ${MAX_ROWS} are allowed.` });
  return { semesters: [...into.bySem.entries()].sort((a, b) => a[0] - b[0]).map(([semester, rows]) => ({ semester, rows })), problems: into.problems };
}

/** The flat table: Semester | Description | From | To. `noHeader` when the sheet has no such header. */
export function parseCalendarSheet(table: string[][], rowNumbers: number[] | null, year: number, academicYear: string): CalendarImport & { noHeader?: true } {
  const at = (i: number) => rowNumbers?.[i] ?? i + 1;
  const headerAt = table.findIndex((r, i) => i < 6 && r.some((c) => /^sem/.test(norm(c))) && r.some((c) => /descr/.test(norm(c))));
  if (headerAt < 0) return { semesters: [], problems: [{ rowNumber: 1, message: "The file needs the columns Semester, Description, From and To." }], noHeader: true };
  const head = table[headerAt].map(norm);
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cSem = col(/^sem/), cFrom = col(/^(from|start)/), cTo = col(/^(to|end|till|upto)/);
  const cols: Cols = { desc: col(/descr/), from: cFrom, to: cTo };
  if (cFrom < 0 && cTo < 0) return { semesters: [], problems: [{ rowNumber: at(headerAt), message: 'The file needs a "From" column.' }] };
  const into: Collector = { bySem: new Map(), problems: [], window: calendarWindow(academicYear) };
  for (let i = headerAt + 1; i < table.length; i++) {
    const cells = table[i];
    if (cells.every((c) => !c.trim())) continue;
    const semCell = (cells[cSem] ?? "").trim();
    if (!semCell && !(cells[cols.desc] ?? "").trim()) continue;
    const semester = readSemesterCell(semCell, year);
    if (semester == null) { into.problems.push({ rowNumber: at(i), message: `Semester "${semCell || "(blank)"}" is not one of this year's semesters (1 and 2, or ${semestersOfYear(year).join(" and ")}).` }); continue; }
    collectLine(cells, cols, semester, at(i), into);
  }
  const out = finish(into);
  if (out.semesters.length === 0 && out.problems.length === 0) out.problems.push({ rowNumber: at(headerAt), message: "The file has no calendar rows under the header." });
  return out;
}

/** The printed layout: a "... I Semester ..." heading, then Description | From | To rows (no Semester column). */
export function parseCalendarBlocks(table: string[][], rowNumbers: number[] | null, year: number, academicYear: string): CalendarImport {
  const at = (i: number) => rowNumbers?.[i] ?? i + 1;
  const into: Collector = { bySem: new Map(), problems: [], window: calendarWindow(academicYear) };
  let semester: number | null = null;
  let cols: Cols | null = null;
  for (let i = 0; i < table.length; i++) {
    const cells = table[i];
    const nonBlank = cells.filter((c) => c.trim());
    if (nonBlank.length === 0) { cols = null; continue; }
    const text = nonBlank[0];
    const heading = nonBlank.length === 1 && text.match(/\b(I{1,2}|1|2|3|4|5|6|7|8)\s*(?:ST|ND|RD|TH)?\s*SEM(?:ESTER)?\b/i);
    if (heading) { semester = readSemesterCell(heading[1], year); cols = null; continue; }
    const head = cells.map(norm);
    if (head.some((h) => /^descr/.test(h)) && head.some((h) => /^(from|start)/.test(h))) {
      cols = { desc: head.findIndex((h) => /^descr/.test(h)), from: head.findIndex((h) => /^(from|start)/.test(h)), to: head.findIndex((h) => /^(to|end|till|upto)/.test(h)) };
      continue;
    }
    // A note under the table ("Note: the examination schedule ...") is one cell, not a calendar line.
    if (nonBlank.length === 1) { cols = null; continue; }
    if (!cols || semester == null) continue;
    collectLine(cells, cols, semester, at(i), into);
  }
  return finish(into);
}

export interface CalendarSheetInput { name: string; rows: string[][]; rowNumbers?: number[] }

/**
 * Every sheet of the workbook is tried: the flat table first (the university's "All Activities" sheet), then the
 * printed layout. The first sheet that holds calendar rows - or, failing that, the first with something wrong in it -
 * decides; `sheet` names it.
 */
export function parseCalendarWorkbook(sheets: CalendarSheetInput[], year: number, academicYear: string): CalendarImport & { sheet?: string } {
  const attempts: (CalendarImport & { sheet: string })[] = [];
  for (const layout of ["flat", "blocks"] as const) {
    for (const sh of sheets) {
      const r = layout === "flat"
        ? parseCalendarSheet(sh.rows, sh.rowNumbers ?? null, year, academicYear)
        : parseCalendarBlocks(sh.rows, sh.rowNumbers ?? null, year, academicYear);
      if ("noHeader" in r && r.noHeader) continue;
      if (r.semesters.length === 0 && r.problems.length === 0) continue;
      if (r.problems.length === 0) return { ...r, sheet: sh.name };
      attempts.push({ semesters: r.semesters, problems: r.problems, sheet: sh.name });
    }
  }
  return attempts[0] ?? { semesters: [], problems: [{ rowNumber: 1, message: "The file needs the columns Semester, Description, From and To (or the printed calendar layout)." }] };
}
