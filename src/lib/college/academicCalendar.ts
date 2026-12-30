// Academic Calendar (Semester Changeover): the college's printed calendar for ONE year of study in ONE academic
// year (e.g. II B.Tech, 2026-27) - a list of dated rows per semester (Units of Instruction, Mid / End
// Examinations, holidays ...) - plus, for each semester, WHERE its four semester dates come from:
//
//   Semester Start / Class-Work Start / Class-Work End / Semester End = a chosen row's From or To date
//   (or a typed date). Class-work dates may be left "same as the semester's own".
//
// The calendar is the source; applying it writes the existing CourseYearTiming.semesters (lib/college/semesterDates.ts,
// which keeps every rule about order, overlap and history). Pure: the route loads / stores, this file only decides.

import { ISO_DATE, readSemesterDates, type SemesterDates } from "@/lib/college/semesterDates";
import { academicSessionLabel, parseAcademicYearStart } from "@/lib/college/academicSession";
import { semLabel } from "@/lib/academic/format";

export const CALENDAR_KINDS = ["INSTRUCTION", "MID_EXAM", "HOLIDAYS", "PREP_PRACTICAL", "END_EXAM", "PROJECT", "COMMENCEMENT", "OTHER"] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];
export const KIND_LABEL: Record<CalendarKind, string> = {
  INSTRUCTION: "Instruction", MID_EXAM: "Mid Exam", HOLIDAYS: "Holidays", PREP_PRACTICAL: "Preparation / Practical",
  END_EXAM: "End Exam", PROJECT: "Project", COMMENCEMENT: "Commencement", OTHER: "Other",
};

export interface CalendarRow {
  id: string;
  kind: CalendarKind;
  description: string;
  from: string;
  /** "" = a single day (Commencement rows). */
  to: string;
  /** Typed duration; absent = worked out from the dates. */
  weeks?: number;
}
/** A semester date taken from a row's From / To, or typed. */
export type DateRef = { rowId: string; edge: "from" | "to" } | { date: string };
export interface SemesterMap { start?: DateRef; classWorkStart?: DateRef; classWorkEnd?: DateRef; end?: DateRef }
export const MAP_KEYS = ["start", "classWorkStart", "classWorkEnd", "end"] as const;
export type MapKey = (typeof MAP_KEYS)[number];
export interface CalendarSemester {
  semester: number; rows: CalendarRow[]; map: SemesterMap;
  /** Optional: class work runs on to this date, past the Class-Work End chosen above (lib/college/semesterDates.ts). */
  classWorkExtendedTo?: string;
}

export interface AcademicCalendar {
  id: string;
  catalogId: string;
  /** Programme name as printed ("B.Tech"). */
  programme: string;
  /** "2026-27". */
  academicYear: string;
  /** Year of study (1-4). */
  year: number;
  /** "2025" - the admitted batch, printed in the semester banners. */
  batch: string;
  refNo: string;
  issuedOn: string;
  semesters: CalendarSemester[];
  /** course ids (departments) that follow this calendar. */
  courseIds: string[];
  rev: number;
  updatedByName?: string;
  updatedAt?: string;
  /**
   * The revised calendar (exams postponed, holidays moved ...). Kept BESIDE the original, never over it: `semesters`,
   * `refNo` and `issuedOn` above stay the original calendar. Students see the revised one; staff see both.
   */
  revision?: CalendarRevision;
}

export interface CalendarRevision {
  semesters: CalendarSemester[];
  refNo: string;
  /** The revised calendar's own date (YYYY-MM-DD). */
  issuedOn: string;
  /** Why it was revised - shown to everyone who sees it. */
  reason: string;
  revisedByName?: string;
  /** ISO time it was saved. */
  revisedAt?: string;
}

/** What a viewer who must see only the current calendar reads: the revised one when there is one, else the original. */
export function effectiveCalendar<T extends Pick<AcademicCalendar, "semesters" | "refNo" | "issuedOn" | "revision">>(c: T): Omit<T, "revision"> & { revised: boolean } {
  const { revision, ...rest } = c;
  if (!revision) return { ...rest, revised: false };
  return { ...rest, semesters: revision.semesters, refNo: revision.refNo || c.refNo, issuedOn: revision.issuedOn || c.issuedOn, revised: true };
}

export const MAX_ROWS = 40;
export const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

export const isDate = (v: unknown): v is string => typeof v === "string" && ISO_DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** The two semesters of a year of study: Year 2 -> 3 and 4. */
export const semestersOfYear = (year: number): [number, number] => [2 * year - 1, 2 * year];
export const semesterInYear = (semester: number) => (semester % 2 === 1 ? 1 : 2);

/** Weeks from the dates: inclusive days / 7, rounded, at least 1 (20/07 - 12/09 = 55 days = 8). null with no / bad To. */
export function autoWeeks(from: string, to: string): number | null {
  if (!isDate(from) || !isDate(to) || to < from) return null;
  return Math.max(1, Math.round(((ms(to) - ms(from)) / 86400000 + 1) / 7));
}
/** The duration shown: the typed one, else the worked-out one. */
export const weeksOf = (r: Pick<CalendarRow, "from" | "to" | "weeks">): number | null => (r.weeks && r.to ? r.weeks : autoWeeks(r.from, r.to));

/** Inclusive days between From and To (4 for 01/07 - 04/07). null with no / bad To. */
export function autoDays(from: string, to: string): number | null {
  if (!isDate(from) || !isDate(to) || to < from) return null;
  return (ms(to) - ms(from)) / 86400000 + 1;
}
/** Text for a duration, as the printed calendar writes it: whole weeks and the days left over ("6W,3D", "1W,3D", "3D", "3W").
 *  A remainder of 6 days counts as one more week (55 days = 8W, 20 days = 3W). A typed duration is shown in weeks only. */
export function durationLabel(r: Pick<CalendarRow, "from" | "to" | "weeks">): string {
  if (r.weeks && r.to) return `${r.weeks}W`;
  const days = autoDays(r.from, r.to);
  if (days === null) return "";
  let weeks = Math.floor(days / 7);
  let rest = days % 7;
  if (rest === 6) { weeks += 1; rest = 0; }
  return [weeks > 0 ? `${weeks}W` : "", rest > 0 ? `${rest}D` : ""].filter(Boolean).join(",");
}

/** Dates a calendar for an academic year may hold: the year it starts in through the end of the next (a semester ends
 *  in May and a project runs into June, past the April-March year). */
export function calendarWindow(academicYear: string): { min: string; max: string } | null {
  const s = parseAcademicYearStart(academicYear);
  return s == null ? null : { min: `${s}-01-01`, max: `${s + 1}-12-31` };
}

export function refDate(rows: CalendarRow[], ref?: DateRef): string {
  if (!ref) return "";
  if ("date" in ref) return isDate(ref.date) ? ref.date : "";
  const r = rows.find((x) => x.id === ref.rowId);
  return r ? (ref.edge === "to" ? r.to : r.from) : "";
}

/** The semester's four dates from its mapping, checked by the same rules as every other way of setting them. */
export function resolveSemester(s: CalendarSemester, year?: number | null): { ok: true; dates: SemesterDates } | { ok: false; error: string } {
  const n = `Semester ${year ? semLabel(s.semester, year) : s.semester}`;
  const get = (k: MapKey) => refDate(s.rows, s.map[k]);
  if (!get("start")) return { ok: false, error: `${n}: choose where the Semester Start comes from.` };
  if (!get("end")) return { ok: false, error: `${n}: choose where the Semester End comes from.` };
  if (s.map.classWorkStart && !get("classWorkStart")) return { ok: false, error: `${n}: the Class-Work Start points to a date that is not set.` };
  if (s.map.classWorkEnd && !get("classWorkEnd")) return { ok: false, error: `${n}: the Class-Work End points to a date that is not set.` };
  return readSemesterDates({ semester: s.semester, startDate: get("start"), classWorkStart: get("classWorkStart"), classWorkEnd: get("classWorkEnd"), endDate: get("end"), classWorkExtendedTo: s.classWorkExtendedTo }, year);
}

/** A starting point for the mapping: first Instruction From, last Mid Exam To, last End Exam To (works on blank dates too). */
export function suggestMap(rows: CalendarRow[]): SemesterMap {
  const first = [...rows].filter((r) => r.kind === "INSTRUCTION").sort((a, b) => a.from.localeCompare(b.from))[0];
  const mids = rows.filter((r) => r.kind === "MID_EXAM");
  const ends = rows.filter((r) => r.kind === "END_EXAM");
  const lastOf = (l: CalendarRow[]) => [...l].sort((a, b) => a.to.localeCompare(b.to)).at(-1);
  const map: SemesterMap = {};
  if (first) { map.start = { rowId: first.id, edge: "from" }; }
  const mid = lastOf(mids); if (mid) map.classWorkEnd = { rowId: mid.id, edge: "to" };
  const end = lastOf(ends); if (end) map.end = { rowId: end.id, edge: "to" };
  return map;
}

const row = (kind: CalendarKind, description: string): Omit<CalendarRow, "id"> => ({ kind, description, from: "", to: "" });
/** The rows of a standard calendar (dates blank). */
export function templateRows(semester: number, year: number, programme: string): Omit<CalendarRow, "id">[] {
  const odd = semesterInYear(semester) === 1;
  const next = odd ? `Commencement of ${ROMAN[2]} Semester Class Work` : `Commencement of Class Work for ${ROMAN[year + 1] ?? year + 1} ${shortProgramme(programme)} – I Semester`;
  return odd
    ? [row("INSTRUCTION", "I Unit of Instructions"), row("MID_EXAM", "I Mid Examinations"), row("INSTRUCTION", "II Unit of Instructions"), row("HOLIDAYS", "Dasara Holidays"),
      row("INSTRUCTION", "II Unit of Instructions (Continued...)"), row("MID_EXAM", "II Mid Examinations"), row("PREP_PRACTICAL", "Preparation & Practical Examinations"),
      row("END_EXAM", "End Examinations"), row("COMMENCEMENT", next)]
    : [row("INSTRUCTION", "I Unit of Instructions"), row("HOLIDAYS", "Sankranti Holidays"), row("INSTRUCTION", "I Unit of Instructions (Continued...)"), row("MID_EXAM", "I Mid Examinations"),
      row("INSTRUCTION", "II Unit of Instructions"), row("MID_EXAM", "II Mid Examinations"), row("PREP_PRACTICAL", "Preparation & Practical Examinations"),
      row("END_EXAM", "End Examinations"), row("PROJECT", "Community Service Project"), row("COMMENCEMENT", next)];
}

/** "Bachelor of Technology" -> "B.Tech" (a programme already written short is left as it is). */
const SHORT_PROGRAMMES: [RegExp, string][] = [
  [/^bachelor of technology$/i, "B.Tech"], [/^master of technology$/i, "M.Tech"], [/^master of business administration$/i, "MBA"],
  [/^master of computer applications$/i, "MCA"], [/^bachelor of pharmacy$/i, "B.Pharm"], [/^master of pharmacy$/i, "M.Pharm"],
  [/^bachelor of science$/i, "B.Sc"], [/^master of science$/i, "M.Sc"], [/^bachelor of computer applications$/i, "BCA"],
];
export const programmeShort = (name: string) => SHORT_PROGRAMMES.find(([re]) => re.test(name.trim()))?.[1] ?? name;

/** programmeShort, with the headings' full stop on Tech degrees: "B.Tech." / "M.Tech.". */
export function shortProgramme(programme: string): string {
  const short = programmeShort(programme);
  const hit = short.trim().match(/^([bm])\.?\s*tech\.?$/i);
  return hit ? `${hit[1].toUpperCase()}.Tech.` : short;
}

/** A saved "Commencement of IV <programme> I Sem Class Work" row, shown in today's wording. Stored text is unchanged. */
export function displayDescription(description: string): string {
  const hit = description.trim().match(/^commencement of ([IVX]+) (.+?) I Sem(?:ester)? class ?work$/i);
  return hit ? `Commencement of Class Work for ${hit[1].toUpperCase()} ${shortProgramme(hit[2])} – I Semester` : description;
}

/** "II B.Tech. – I Semester (2025 Admitted Batch)". */
export function semesterHeading(c: Pick<AcademicCalendar, "year" | "programme" | "batch">, semester: number): string {
  return `${ROMAN[c.year] ?? c.year} ${shortProgramme(c.programme)} – ${ROMAN[semesterInYear(semester)]} Semester${c.batch ? ` (${c.batch} Admitted Batch)` : ""}`;
}

// ─── Checking a posted calendar ──────────────────────────────────────────────

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function cleanRef(v: unknown, rows: CalendarRow[], label: string, n: string): { ok: true; ref?: DateRef } | { ok: false; error: string } {
  if (v == null) return { ok: true };
  const o = v as { rowId?: unknown; edge?: unknown; date?: unknown };
  if (typeof o.date === "string" && o.rowId == null) {
    return isDate(o.date) ? { ok: true, ref: { date: o.date } } : { ok: false, error: `${n}: ${label} is not a valid date.` };
  }
  const r = rows.find((x) => x.id === o.rowId);
  if (!r) return { ok: false, error: `${n}: ${label} points to a row that no longer exists.` };
  if (o.edge !== "from" && o.edge !== "to") return { ok: false, error: `${n}: ${label} needs a From or To date.` };
  if (o.edge === "to" && !r.to) return { ok: false, error: `${n}: ${label} points to "${r.description}", which has no To date.` };
  return { ok: true, ref: { rowId: r.id, edge: o.edge } };
}

export type CalendarBody = Omit<AcademicCalendar, "id" | "courseIds" | "rev" | "updatedByName" | "updatedAt">;

/** Reads and checks a posted calendar. Rows keep their posted order. Nothing is trusted: ids, dates, mapping. */
export function cleanCalendar(input: unknown): { ok: true; calendar: CalendarBody } | { ok: false; error: string } {
  const b = (input ?? {}) as Record<string, unknown>;
  const catalogId = text(b.catalogId, 120);
  if (!catalogId) return { ok: false, error: "Select the programme." };
  const startYear = parseAcademicYearStart(typeof b.academicYear === "string" ? b.academicYear : "");
  if (startYear == null) return { ok: false, error: "Select the academic year." };
  const academicYear = academicSessionLabel(startYear);
  const win = calendarWindow(academicYear)!;
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 1 || year > 8) return { ok: false, error: "Select the year." };
  const issuedOn = text(b.issuedOn, 10);
  if (issuedOn && !isDate(issuedOn)) return { ok: false, error: "Enter the calendar's date as a valid date, or leave it blank." };

  const wanted = semestersOfYear(year);
  const list = Array.isArray(b.semesters) ? (b.semesters as Record<string, unknown>[]) : [];
  if (list.length !== 2 || !wanted.every((n) => list.some((s) => Number(s?.semester) === n))) {
    return { ok: false, error: `A Year ${year} calendar has Semester ${semLabel(wanted[0], year)} and Semester ${semLabel(wanted[1], year)}.` };
  }
  const usedIds = new Set<string>();
  const semesters: CalendarSemester[] = [];
  let total = 0;
  for (const n of wanted) {
    const s = list.find((x) => Number(x.semester) === n)!;
    const name = `Semester ${semLabel(n, year)}`;
    const rawRows = Array.isArray(s.rows) ? (s.rows as Record<string, unknown>[]) : [];
    if (rawRows.length > MAX_ROWS) return { ok: false, error: `${name}: at most ${MAX_ROWS} rows.` };
    const rows: CalendarRow[] = [];
    for (const [i, r] of rawRows.entries()) {
      const at = `${name}, row ${i + 1}`;
      const id = text(r.id, 40);
      if (!/^[\w-]{1,40}$/.test(id) || usedIds.has(id)) return { ok: false, error: `${at}: this row is not valid. Reload the page and try again.` };
      usedIds.add(id);
      const description = text(r.description, 120);
      if (!description) return { ok: false, error: `${at}: enter the description.` };
      const from = typeof r.from === "string" ? r.from : "";
      const to = typeof r.to === "string" ? r.to : "";
      if (!isDate(from)) return { ok: false, error: `${at} (${description}): enter the From date.` };
      if (to && !isDate(to)) return { ok: false, error: `${at} (${description}): the To date is not a valid date.` };
      if (to && to < from) return { ok: false, error: `${at} (${description}): the To date can't be before the From date.` };
      for (const d of [from, to].filter(Boolean)) if (d < win.min || d > win.max) return { ok: false, error: `${at} (${description}): dates must fall between ${win.min} and ${win.max} for the ${academicYear} academic year.` };
      const kind = (CALENDAR_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as CalendarKind) : "OTHER";
      const wk = r.weeks == null || r.weeks === "" ? undefined : Number(r.weeks);
      if (wk !== undefined && (!Number.isInteger(wk) || wk < 1 || wk > 104)) return { ok: false, error: `${at} (${description}): weeks must be a whole number from 1 to 104.` };
      // A typed duration equal to the worked-out one is no override; with no To date there is no duration.
      const keep = wk !== undefined && !!to && wk !== autoWeeks(from, to);
      rows.push({ id, kind, description, from, to, ...(keep ? { weeks: wk } : {}) });
    }
    // Rows keep the order they were arranged in (drag and drop in the editor); nothing is re-sorted by date.
    total += rows.length;
    const m = (s.map ?? {}) as Record<string, unknown>;
    const map: SemesterMap = {};
    for (const [key, label] of [["start", "Semester Start"], ["classWorkStart", "Class-Work Start"], ["classWorkEnd", "Class-Work End"], ["end", "Semester End"]] as const) {
      const ref = cleanRef(m[key], rows, label, name);
      if (!ref.ok) return ref;
      if (ref.ref) map[key] = ref.ref;
    }
    const extended = text(s.classWorkExtendedTo, 10);
    if (extended && !isDate(extended)) return { ok: false, error: `${name}: enter a valid Class-Work Extended To date, or leave it blank.` };
    const sem: CalendarSemester = { semester: n, rows, map, ...(extended ? { classWorkExtendedTo: extended } : {}) };
    // A mapping that is complete must hold together (order); an unfinished one is allowed to be saved.
    if (map.start && map.end) { const r = resolveSemester(sem, year); if (!r.ok) return r; }
    semesters.push(sem);
  }
  if (total === 0) return { ok: false, error: "Add at least one row to the calendar." };
  return { ok: true, calendar: { catalogId, programme: text(b.programme, 60), academicYear, year, batch: text(b.batch, 40), refNo: text(b.refNo, 60), issuedOn, semesters } };
}

/**
 * Reads a posted REVISED calendar: the same rules as the original (rows, dates, mapping), plus the reason it was revised.
 * The programme, academic year and year of study must be those of the calendar it revises.
 */
export function cleanRevision(input: unknown, original: Pick<AcademicCalendar, "catalogId" | "academicYear" | "year">): { ok: true; revision: Omit<CalendarRevision, "revisedByName" | "revisedAt"> } | { ok: false; error: string } {
  const read = cleanCalendar(input);
  if (!read.ok) return read;
  const c = read.calendar;
  if (c.catalogId !== original.catalogId || c.academicYear !== original.academicYear || c.year !== original.year) {
    return { ok: false, error: "A revised calendar is for the same programme, academic year and year as the original." };
  }
  const reason = text((input as { reason?: unknown } | null)?.reason, 300);
  if (!reason) return { ok: false, error: "Enter the reason for the revision (for example: Mid Exams postponed)." };
  return { ok: true, revision: { semesters: c.semesters, refNo: c.refNo, issuedOn: c.issuedOn, reason } };
}

/** What a semester's stored dates say about the calendar: "Same", "Differs", or "Not set". */
export function compareWithStored(calendarDates: SemesterDates, stored: SemesterDates | undefined): "SAME" | "DIFFERS" | "NOT_SET" {
  if (!stored) return "NOT_SET";
  const k = (s: SemesterDates) => `${s.start}|${s.classWorkStart}|${s.classWorkEnd}|${s.end}|${s.classWorkPlannedEnd ?? ""}`;
  return k(calendarDates) === k(stored) ? "SAME" : "DIFFERS";
}

/** As on the printed sheet: commencement, holiday and vacation rows are bold. Decided by the row's wording only (the editor no longer asks for a type). */
export const isBoldRow = (r: Pick<CalendarRow, "description">) => /commencement|holiday|vacation/i.test(r.description);
