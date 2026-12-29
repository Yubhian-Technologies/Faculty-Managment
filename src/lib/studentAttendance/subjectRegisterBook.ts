// The faculty's Subject Attendance Register, laid out like the printed register book: a row per student, a column per
// class held (date over period), each cell P / A / OD / "-", then the counts under every column and the Assessment page.
// Pure and browser-safe: the route (class-work-records/register) gives the cells, the PDF / Excel builders lay it out.
//
// Counting is the same as every report (counting.ts): a class is HELD for a student when they are on its list ("-" =
// not on it), and ATTENDED when Present or On Duty.

/** A register cell from the route: "A", "OD", "-", or the running count of classes attended ("1", "2" ...). */
export type RouteCell = string;
export type BookMark = "P" | "A" | "OD" | "-";

export interface BookColumn { date: string; periodNumber: number | null; labBatch?: string; rebuilt?: boolean }
/** Totals brought forward for a past period with no daily marks (the college's Excel, broughtForward.ts). */
export interface BroughtForward { held: number; attended: number }
export interface BookStudentIn { id: string; rollNumber: string; name: string; cells: RouteCell[]; section?: string; bf?: BroughtForward | null }

export interface BookRow {
  id: string;
  rollNumber: string;
  name: string;
  section?: string;
  marks: BookMark[];
  /** The brought-forward totals already added into held / attended (shown in their own B/F column). */
  bf?: BroughtForward;
  /** Classes held in all: the dated classes on the student's list + the brought-forward ones. */
  held: number;
  attended: number;
  /** attended / held x 100, unrounded; null when nothing was held for the student. */
  percent: number | null;
}

export interface Book {
  columns: BookColumn[];
  rows: BookRow[];
  /** Some student has brought-forward totals: the register shows a B/F column. */
  hasBf: boolean;
  /** Per column: students marked Absent / Present (On Duty counts as present). */
  absentByColumn: number[];
  presentByColumn: number[];
}

/** "24/27" (attended / held) for the B/F column; "-" when the student has none. */
export function bfText(bf: BroughtForward | null | undefined): string {
  return bf ? `${bf.attended}/${bf.held}` : "-";
}

/** The route's running count turns into P; everything else is kept. */
export function bookMark(cell: RouteCell): BookMark {
  if (cell === "A" || cell === "OD" || cell === "-") return cell;
  return "P";
}

/** "P2" under the date; "-" when the class has no period number. */
export function periodLabel(periodNumber: number | null | undefined): string {
  return typeof periodNumber === "number" ? `P${periodNumber}` : "-";
}

/** "2026-12-07" -> "07/12" */
export function dayMonth(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** The whole percentage printed in the register: never rounded up, so 74.6% is printed 74% (and is below 75). */
export function wholePercent(p: number | null): string {
  return p == null ? "-" : `${Math.floor(p + 1e-9)}%`;
}

export const isShort = (p: number | null): boolean => p != null && p < 75;

export function buildBook(columns: readonly BookColumn[], students: readonly BookStudentIn[]): Book {
  const rows: BookRow[] = students.map((s) => {
    const marks = columns.map((_, i) => bookMark(s.cells[i] ?? "-"));
    const bf = s.bf && (s.bf.held > 0 || s.bf.attended > 0) ? { held: s.bf.held, attended: s.bf.attended } : undefined;
    const held = marks.filter((m) => m !== "-").length + (bf?.held ?? 0);
    const attended = marks.filter((m) => m === "P" || m === "OD").length + (bf?.attended ?? 0);
    return {
      id: s.id, rollNumber: s.rollNumber, name: s.name, ...(s.section ? { section: s.section } : {}),
      marks, ...(bf ? { bf } : {}), held, attended, percent: held > 0 ? (attended * 100) / held : null,
    };
  });
  return {
    columns: [...columns],
    rows,
    hasBf: rows.some((r) => r.bf),
    absentByColumn: columns.map((_, i) => rows.filter((r) => r.marks[i] === "A").length),
    presentByColumn: columns.map((_, i) => rows.filter((r) => r.marks[i] === "P" || r.marks[i] === "OD").length),
  };
}

/** Splits `count` items into pages of at most `size`: [start, end) pairs; one empty page when there is nothing. */
export function chunks(count: number, size: number): [number, number][] {
  const per = Math.max(1, Math.floor(size));
  if (count <= 0) return [[0, 0]];
  const out: [number, number][] = [];
  for (let i = 0; i < count; i += per) out.push([i, Math.min(count, i + per)]);
  return out;
}

/** About how many characters of a name fit on one line of the printed Name column. */
export const NAME_CHARS_PER_LINE = 32;

/** The lines a name takes when it wraps in the Name column (1 for most, 2-3 for long ones). */
export function nameLines(name: string, perLine = NAME_CHARS_PER_LINE): number {
  return Math.min(3, Math.max(1, Math.ceil((name ?? "").trim().length / perLine)));
}

/**
 * Splits the students into sheets of at most `lines` lines: a long name that wraps takes 2 (or 3), so a sheet of many
 * long names holds fewer students and never runs off the page. [start, end) pairs; one empty sheet when none.
 */
export function rowSheets(names: readonly string[], lines: number, perLine = NAME_CHARS_PER_LINE): [number, number][] {
  if (names.length === 0) return [[0, 0]];
  const out: [number, number][] = [];
  let start = 0;
  let used = 0;
  names.forEach((n, i) => {
    const w = nameLines(n, perLine);
    if (i > start && used + w > lines) { out.push([start, i]); start = i; used = 0; }
    used += w;
  });
  out.push([start, names.length]);
  return out;
}

/** Only students absent at least once (the page's filter); the column counts still describe the whole class. */
export function onlyAbsentees(book: Book): Book {
  return { ...book, rows: book.rows.filter((r) => r.marks.includes("A")) };
}

// ── Assessment page ────────────────────────────────────────────────────────
// Laid out from the Exam Cell's internal marks setup for the subject (lib/studentAttendance/subjectRegisterServer.ts):
//   Internal Marks  - a column per component in order; a component taken from a Mid is a group "MID-I" with that
//                     Mid's parts (the Mid exam format's Descriptive / Quiz / Activity, as on the frozen Mid sheet)
//                     then the component itself (M1)
//   Internal / Total Marks - the internal total by the Exam Cell's rule (added up, or Best x 0.8 + Least x 0.2 of the
//                     two Mids - lib/exams/midCombine.ts), out of the Internal Maximum Marks
//   External        - theory only, out of the External Maximum Marks, left blank (results come later)
//   Remarks         - blank
// With no setup: the Mid / CIE columns from the sheets and one blank "Internal Marks" column.

/** A value printed in a marks column: marks, "AB" (absent for the Mid) or null (blank). */
export type ExtraMark = number | "AB" | null;
/** `fullName`: a Mid part printed short as the register book does ("D1" for Descriptive), named in full in the key. */
export interface AssessmentColumn { id: string; name: string; maxMarks: number | null; values: Record<string, ExtraMark>; fullName?: string }
/** `label` "MID-I" groups the columns under one heading; null = one plain column per entry. */
export interface AssessmentGroup { label: string | null; columns: AssessmentColumn[] }
export interface Assessment {
  kind: "THEORY" | "LAB";
  groups: AssessmentGroup[];
  /** "Internal" (theory) / "Total Marks" (lab), out of the Internal Maximum Marks; `formula` under its name. */
  total: { name: string; maxMarks: number | null; formula: string; values: Record<string, number | null> } | null;
  /** Theory: External (70), always blank on the register. */
  external: { maxMarks: number } | null;
  /** Lines added to the key under the table ("CIE: units 1, 2 of 5 submitted"). */
  notes?: string[];
}

/** "MID-I", "MID-II" ... */
export const midGroupLabel = (mid: number) => `MID-${["I", "II", "III", "IV", "V"][mid - 1] ?? String(mid)}`;

/** A Mid part's short code, as in the register book: "Descriptive" -> "D", "Quiz" -> "Q", "Course Activity" -> "CA". */
export const partCode = (label: string) => label.trim().split(/\s+/).map((w) => w[0] ?? "").join("").toUpperCase() || "P";

/** The key's line naming the short codes: "D = Descriptive, Q = Quiz, CA = Course Activity" ("" when none). */
export function partCodesLine(groups: readonly AssessmentGroup[]): string {
  const seen = new Map<string, string>();
  for (const c of groups.flatMap((g) => g.columns)) if (c.fullName) seen.set(partCode(c.fullName), c.fullName);
  return [...seen].map(([code, full]) => `${code} = ${full}`).join(", ");
}

/** A Mid column from that section's Mid sheet: shown only once the Exam Cell froze it (as students see it). */
export function midColumn(
  mid: number,
  sheet: { status: string; sheet?: { paperMax?: number } | null; entries: { studentId: string; absent?: boolean; total: number | null }[] } | null,
  fallbackMax: number | null = null,
): AssessmentColumn {
  const values: Record<string, ExtraMark> = {};
  if (sheet?.status === "FROZEN") {
    for (const e of sheet.entries) values[e.studentId] = e.absent ? "AB" : typeof e.total === "number" ? e.total : null;
  }
  const max = typeof sheet?.sheet?.paperMax === "number" && sheet.sheet.paperMax > 0 ? sheet.sheet.paperMax : fallbackMax;
  return { id: `mid${mid}`, name: `Mid ${mid}`, maxMarks: max, values };
}

/**
 * A frozen Mid sheet's parts (a Mid exam format sheet: Descriptive / Quiz / Course Activity), each with its own
 * marks: `partValues` = student -> part id -> marks / "AB" / null. A one-paper sheet has no parts to show ([]).
 */
export function midPartColumns(
  mid: number,
  sheet: { status: string; sheet?: { source?: string; parts?: { id: string; label: string; max: number }[] } | null } | null,
  partValues: Record<string, Record<string, ExtraMark>>,
): AssessmentColumn[] {
  if (sheet?.sheet?.source !== "FORMAT" || !sheet.sheet.parts || sheet.sheet.parts.length < 2) return [];
  const frozen = sheet.status === "FROZEN";
  return sheet.sheet.parts.map((p) => ({
    id: `mid${mid}_${p.id}`, name: `${partCode(p.label)}${mid}`, fullName: p.label, maxMarks: p.max,
    values: frozen ? Object.fromEntries(Object.entries(partValues).map(([sid, v]) => [sid, v[p.id] ?? null])) : {},
  }));
}

/**
 * The CIE column: the SUBMITTED units added up (absent = 0), out of every planned unit's marks. A student shows a
 * value once any unit is in; units not submitted yet count nothing. The note says how many are in.
 */
export function cieColumn(
  plannedUnits: number[],
  unitMarks: number,
  sheets: { unit: number; status: string; entries: { studentId: string; marks: number | null; absent?: boolean }[] }[],
): { column: AssessmentColumn; note: string } {
  const planned = [...new Set(plannedUnits)].sort((a, b) => a - b);
  const submitted = sheets.filter((s) => s.status === "SUBMITTED" && planned.includes(s.unit)).sort((a, b) => a.unit - b.unit);
  const values: Record<string, ExtraMark> = {};
  for (const s of submitted) {
    for (const e of s.entries) {
      const m = e.absent ? 0 : typeof e.marks === "number" ? e.marks : null;
      if (m == null) continue;
      const cur = values[e.studentId];
      values[e.studentId] = Math.round(((typeof cur === "number" ? cur : 0) + m) * 100) / 100;
    }
  }
  const done = submitted.map((s) => s.unit);
  const note = done.length === 0
    ? `CIE: no unit submitted yet (${planned.length} planned)`
    : done.length === planned.length
      ? `CIE: all ${planned.length} units submitted`
      : `CIE: unit${done.length === 1 ? "" : "s"} ${done.join(", ")} of ${planned.length} submitted`;
  return { column: { id: "cie", name: "CIE", maxMarks: planned.length > 0 && unitMarks > 0 ? planned.length * unitMarks : null, values }, note };
}

export interface AssessmentRow {
  id: string;
  rollNumber: string;
  name: string;
  held: number;
  attended: number;
  percent: number | null;
  /** Every marks column of `assessment.groups`, in order. */
  cells: ExtraMark[];
  /** The Internal / Total Marks column (null = blank). */
  total: number | null;
}

/** Every marks column of the page, in order (the groups flattened). */
export const assessmentColumns = (a: Assessment | null | undefined): AssessmentColumn[] => (a?.groups ?? []).flatMap((g) => g.columns);

export function assessmentRows(book: Book, assessment: Assessment | null | undefined): AssessmentRow[] {
  const cols = assessmentColumns(assessment);
  return book.rows.map((r) => ({
    id: r.id, rollNumber: r.rollNumber, name: r.name, held: r.held, attended: r.attended, percent: r.percent,
    cells: cols.map((c) => c.values?.[r.id] ?? null),
    total: assessment?.total?.values?.[r.id] ?? null,
  }));
}
