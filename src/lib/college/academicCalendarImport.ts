// Import of the printed academic calendar from a sheet (Excel / CSV): one row per calendar line -
//   Semester | Description | From | To          (a Commencement-type line has only From)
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
  const t = raw.trim().toUpperCase().replace(/^SEM(ESTER)?\.?\s*/, "");
  if (t === "I" || t === "1") return first;
  if (t === "II" || t === "2") return second;
  const n = Number(t);
  return n === first || n === second ? n : null;
}

/** `table` = the sheet's rows as text, header row first (found in the first few rows). */
export function parseCalendarSheet(table: string[][], rowNumbers: number[] | null, year: number, academicYear: string): CalendarImport {
  const problems: ImportProblem[] = [];
  const at = (i: number) => rowNumbers?.[i] ?? i + 1;
  const headerAt = table.findIndex((r, i) => i < 6 && r.some((c) => /^sem/.test(norm(c))) && r.some((c) => /descr/.test(norm(c))));
  if (headerAt < 0) return { semesters: [], problems: [{ rowNumber: 1, message: "The file needs the columns Semester, Description, From and To." }] };
  const head = table[headerAt].map(norm);
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cSem = col(/^sem/), cDesc = col(/descr/), cFrom = col(/^(from|start)/), cTo = col(/^(to|end|till|upto)/);
  if (cFrom < 0) return { semesters: [], problems: [{ rowNumber: at(headerAt), message: 'The file needs a "From" column.' }] };

  const window = calendarWindow(academicYear);
  const bySem = new Map<number, Omit<CalendarRow, "id">[]>();
  for (let i = headerAt + 1; i < table.length; i++) {
    const cells = table[i];
    if (cells.every((c) => !c.trim())) continue;
    const rowNumber = at(i);
    const description = (cells[cDesc] ?? "").trim();
    const semCell = (cells[cSem] ?? "").trim();
    if (!description && !semCell) continue;
    const semester = readSemesterCell(semCell, year);
    if (semester == null) { problems.push({ rowNumber, message: `Semester "${semCell || "(blank)"}" is not one of this year's semesters (1 and 2, or ${semestersOfYear(year).join(" and ")}).` }); continue; }
    if (!description) { problems.push({ rowNumber, message: "Description is missing." }); continue; }
    const fromRaw = (cells[cFrom] ?? "").trim();
    const toRaw = cTo >= 0 ? (cells[cTo] ?? "").trim() : "";
    const from = fromRaw ? readCalendarDate(fromRaw) : "";
    const to = toRaw ? readCalendarDate(toRaw) : "";
    if (fromRaw && from === null) { problems.push({ rowNumber, message: `From "${fromRaw}" is not a date (use DD/MM/YYYY).` }); continue; }
    if (toRaw && to === null) { problems.push({ rowNumber, message: `To "${toRaw}" is not a date (use DD/MM/YYYY).` }); continue; }
    if (!from && to) { problems.push({ rowNumber, message: "To is given but From is empty." }); continue; }
    if (from && to && to < from) { problems.push({ rowNumber, message: "To is before From." }); continue; }
    for (const d of [from, to]) {
      if (d && window && (d < window.min || d > window.max)) { problems.push({ rowNumber, message: `${d.split("-").reverse().join("/")} is outside academic year ${academicYear}.` }); break; }
    }
    if (problems.at(-1)?.rowNumber === rowNumber) continue;
    const list = bySem.get(semester) ?? [];
    list.push({ kind: kindOfDescription(description), description: description.slice(0, 120), from: from ?? "", to: to ?? "" });
    bySem.set(semester, list);
  }
  for (const [sem, rows] of bySem) if (rows.length > MAX_ROWS) problems.push({ rowNumber: 0, message: `Semester ${sem} has ${rows.length} rows; at most ${MAX_ROWS} are allowed.` });
  if (bySem.size === 0 && problems.length === 0) problems.push({ rowNumber: at(headerAt), message: "The file has no calendar rows under the header." });
  return { semesters: [...bySem.entries()].sort((a, b) => a[0] - b[0]).map(([semester, rows]) => ({ semester, rows })), problems };
}
