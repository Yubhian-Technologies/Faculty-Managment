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

export interface AssessmentComponent { id: string; name: string; maxMarks: number | null }
export interface Assessment {
  components: AssessmentComponent[];
  /** studentId -> component id -> marks (null / missing = not entered or not submitted yet). */
  marks: Record<string, Record<string, number | null>>;
}

export interface AssessmentRow {
  id: string;
  rollNumber: string;
  name: string;
  held: number;
  attended: number;
  percent: number | null;
  marks: (number | null)[];
  /** Sum of the marks entered; null when none is. */
  total: number | null;
}

export function assessmentRows(book: Book, assessment: Assessment | null | undefined): AssessmentRow[] {
  const comps = assessment?.components ?? [];
  return book.rows.map((r) => {
    const mine = assessment?.marks[r.id] ?? {};
    const marks = comps.map((c) => (typeof mine[c.id] === "number" ? mine[c.id] : null));
    const entered = marks.filter((m): m is number => m != null);
    return {
      id: r.id, rollNumber: r.rollNumber, name: r.name, held: r.held, attended: r.attended, percent: r.percent,
      marks, total: entered.length > 0 ? Math.round(entered.reduce((a, b) => a + b, 0) * 100) / 100 : null,
    };
  });
}

/** The Total column's maximum: the components' maxima added up, when every one has one. */
export function totalMax(components: readonly AssessmentComponent[]): number | null {
  if (components.length === 0 || components.some((c) => c.maxMarks == null)) return null;
  return components.reduce((n, c) => n + (c.maxMarks as number), 0);
}
