// A semester's four dates, for one course-year (CourseYearTiming.semesters):
//
//   Semester Start <= Class-Work Start <= Class-Work End <= Semester End
//
// Class-Work Start / End are optional when entered: blank = the Semester Start / End (most colleges start class
// work the day the semester starts). Every save writes all four, so readers never have to default them.
// Who: the Principal / College Admin (Semester Timings, Semester Changeover). The phases these dates drive
// (setup, opened, class work, posting only, closed) are worked out from them elsewhere - this file only decides
// whether a list of dates holds together, and which earlier dates are kept as history when a list is replaced.
// Pure: the routes load the stored timing, plan here, and write.

import { academicSessionLabel, currentAcademicStartYear, parseAcademicYearStart } from "@/lib/college/academicSession";
import { semLabel } from "@/lib/academic/format";

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Who sets semester dates: the Principal and the College Admin (a College Admin login, or anyone holding the
 * College Admin seat - their own role may be another one, the Principal authority is in their held `roles`), and
 * Super Admin. Same answer on the page (useAuthStore user) and the server (session).
 */
export function canSetSemesterDates(who: { role?: string; realRole?: string; roles?: string[] } | null | undefined): boolean {
  if (!who) return false;
  if (who.realRole === "COLLEGE_ADMIN") return true;
  return [who.role, ...(who.roles ?? [])].some((r) => r === "PRINCIPAL" || r === "SUPER_ADMIN" || r === "COLLEGE_ADMIN");
}

/** IST calendar day ("YYYY-MM-DD") of an instant. IST is a fixed +05:30 (no daylight saving), so a plain shift
 *  equals istDateKey (lib/attendance/istTime.ts) without its Intl formatter, which is slow in hot loops. */
export const istDay = (d: Date): string => new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

/** One semester's dates as "YYYY-MM-DD" (IST calendar days). */
export interface SemesterDates {
  semester: number;
  start: string;
  classWorkStart: string;
  /** The last day of class work actually in force: the extension, when one is set. Every rule reads this. */
  classWorkEnd: string;
  /** Set only when class work was extended: the Class-Work End it was extended from. */
  classWorkPlannedEnd?: string;
  end: string;
  /** The academic session the dates were entered for ("2026-27"). */
  academicYear?: string;
}

/** "2-1" when the course-year is known, else the plain number (as before). */
const semName = (n: number, year?: number | null) => (year ? semLabel(n, year) : String(n));

const valid = (iso: unknown): iso is string => typeof iso === "string" && ISO_DATE.test(iso) && !Number.isNaN(new Date(`${iso}T00:00:00Z`).getTime());

/** Input as posted by the forms: class-work dates may be blank. */
export interface SemesterDatesInput { semester?: unknown; startDate?: unknown; classWorkStart?: unknown; classWorkEnd?: unknown; classWorkExtendedTo?: unknown; endDate?: unknown }

/** Reads and checks one posted semester; blank class-work dates take the semester's own. */
export function readSemesterDates(s: SemesterDatesInput, year?: number | null): { ok: true; dates: SemesterDates } | { ok: false; error: string } {
  const semester = Number(s.semester);
  if (!Number.isInteger(semester) || semester < 1) return { ok: false, error: "Each semester needs a valid number (1, 2, 3 ...)." };
  const blank = (v: unknown) => v == null || v === "";
  if (!valid(s.startDate) || !valid(s.endDate)) return { ok: false, error: `Semester ${semName(semester, year)}: enter the Semester Start and Semester End dates.` };
  if ((!blank(s.classWorkStart) && !valid(s.classWorkStart)) || (!blank(s.classWorkEnd) && !valid(s.classWorkEnd))) {
    return { ok: false, error: `Semester ${semName(semester, year)}: enter a valid Class-Work Start and End date, or leave them blank.` };
  }
  const dates: SemesterDates = {
    semester,
    start: s.startDate,
    classWorkStart: valid(s.classWorkStart) ? s.classWorkStart : s.startDate,
    classWorkEnd: valid(s.classWorkEnd) ? s.classWorkEnd : s.endDate,
    end: s.endDate,
  };
  const err = orderError(dates, year);
  if (err) return { ok: false, error: err };
  if (blank(s.classWorkExtendedTo)) return { ok: true, dates };
  const n = `Semester ${semName(semester, year)}`;
  if (!valid(s.classWorkExtendedTo)) return { ok: false, error: `${n}: enter a valid Class-Work Extended To date, or leave it blank.` };
  if (s.classWorkExtendedTo <= dates.classWorkEnd) return { ok: false, error: `${n}: Class-Work Extended To must be after the Class-Work End.` };
  if (s.classWorkExtendedTo > dates.end) return { ok: false, error: `${n}: Class-Work Extended To can't be after the Semester End. Move the Semester End first.` };
  return { ok: true, dates: { ...dates, classWorkPlannedEnd: dates.classWorkEnd, classWorkEnd: s.classWorkExtendedTo } };
}

function orderError(d: SemesterDates, year?: number | null): string | null {
  const n = `Semester ${semName(d.semester, year)}`;
  if (d.classWorkStart < d.start) return `${n}: Class-Work Start can't be before the Semester Start.`;
  if (d.classWorkEnd < d.classWorkStart) return `${n}: Class-Work End can't be before the Class-Work Start.`;
  if (d.end < d.classWorkEnd) return `${n}: Semester End can't be before the Class-Work End.`;
  return null;
}

/** A whole course-year's list: each semester in order, unique numbers, the next one starting after the last ends. */
export function semesterListError(list: SemesterDates[], year?: number | null): string | null {
  const sorted = [...list].sort((a, b) => a.semester - b.semester);
  const seen = new Set<number>();
  for (const s of sorted) {
    if (seen.has(s.semester)) return `Semester ${semName(s.semester, year)} is listed twice.`;
    seen.add(s.semester);
    const err = orderError(s, year);
    if (err) return err;
  }
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start <= sorted[i - 1].end) return `Semester ${semName(sorted[i].semester, year)} must start after Semester ${semName(sorted[i - 1].semester, year)} ends.`;
  }
  return null;
}

/** The first date outside the academic session, as a message; null when inside (or the session has no dates). */
export function outsideSessionError(list: SemesterDates[], session: { label?: string; startDate?: string; endDate?: string } | null | undefined, year?: number | null): string | null {
  if (!session?.startDate || !session.endDate) return null;
  const out = list.find((s) => s.start < session.startDate! || s.end > session.endDate!);
  return out ? `Semester ${semName(out.semester, year)} must fall within the ${session.label ?? "current"} academic year (${session.startDate} to ${session.endDate}).` : null;
}

/** Sets (adds or replaces) one semester in a course-year's list and checks the result. */
export function withSemester(current: SemesterDates[], next: SemesterDates, year?: number | null): { ok: true; semesters: SemesterDates[] } | { ok: false; error: string } {
  const semesters = [...current.filter((s) => s.semester !== next.semester), next].sort((a, b) => a.semester - b.semester);
  const err = semesterListError(semesters, year);
  return err ? { ok: false, error: err } : { ok: true, semesters };
}

/**
 * Replaces several semesters of a course-year at once and checks the RESULT. Setting them one after another
 * judged the half-way state: moving Semester 1's end to February while the old Semester 2 (starting in December) was
 * still stored refused the whole save ("Semester 2 must start after Semester 1 ends") although the new Semester 2
 * was about to replace it.
 */
export function withSemesters(current: SemesterDates[], next: SemesterDates[], year?: number | null): { ok: true; semesters: SemesterDates[] } | { ok: false; error: string } {
  const replaced = new Set(next.map((s) => s.semester));
  const semesters = [...current.filter((s) => !replaced.has(s.semester)), ...next].sort((a, b) => a.semester - b.semester);
  const err = semesterListError(semesters, year);
  return err ? { ok: false, error: err } : { ok: true, semesters };
}

/** "2026-27" for the session the dates belong to: the current session's label, else the April-March year of the start. */
export function sessionLabelFor(start: string, currentSessionLabel?: string | null): string {
  const stored = parseAcademicYearStart(currentSessionLabel);
  return academicSessionLabel(stored ?? currentAcademicStartYear(new Date(`${start}T00:00:00Z`)));
}

const sameRun = (a: SemesterDates, b: SemesterDates) => a.semester === b.semester && a.start === b.start;

/**
 * The finished semesters a new list replaces, kept as history (CourseYearTiming.pastSemesters) so a past date
 * still knows its semester. A stored semester is kept when it has ENDED and the new list no longer holds that
 * same run (same number + start) - e.g. next year's Semester 3 replacing this year's. Never duplicated.
 */
export function supersededSemesters(stored: SemesterDates[], next: SemesterDates[], past: SemesterDates[], today: string = istDay(new Date())): SemesterDates[] {
  return stored.filter((s) => s.end < today && !next.some((n) => sameRun(n, s)) && !past.some((p) => sameRun(p, s)));
}

/** Keeps the academic year a semester was first entered for; stamps new ones with the current session. */
export function stampAcademicYears(next: SemesterDates[], stored: SemesterDates[], currentSessionLabel?: string | null): SemesterDates[] {
  return next.map((n) => ({ ...n, academicYear: stored.find((s) => sameRun(s, n))?.academicYear ?? sessionLabelFor(n.start, currentSessionLabel) }));
}

/** Two lists hold the same dates (academic year ignored). */
export function sameSemesterDates(a: SemesterDates[], b: SemesterDates[]): boolean {
  const key = (l: SemesterDates[]) => [...l].sort((x, y) => x.semester - y.semester).map((s) => `${s.semester}|${s.start}|${s.classWorkStart}|${s.classWorkEnd}|${s.end}|${s.classWorkPlannedEnd ?? ""}`).join(",");
  return key(a) === key(b);
}

// ─── Stored shape ────────────────────────────────────────────────────────────
// Stored as Dates at UTC midnight of the IST day (as Semester Timings always has). Older records have no
// class-work dates: read as the semester's own.

const dayOf = (v: unknown): string => {
  // Also the JSON a browser gets from the API ({ _seconds } / { seconds }), so pages can use the phase rules.
  const t = v as { toDate?: () => Date; _seconds?: number; seconds?: number } | undefined;
  const secs = t?._seconds ?? t?.seconds;
  const d = t?.toDate ? t.toDate() : v instanceof Date ? v : secs != null ? new Date(secs * 1000) : null;
  return d && !Number.isNaN(d.getTime()) ? istDay(d) : "";
};

export interface StoredSemester { semester: number; startDate: unknown; endDate: unknown; classWorkStart?: unknown; classWorkEnd?: unknown; classWorkPlannedEnd?: unknown; academicYear?: string }

export function fromStored(list: StoredSemester[] | undefined | null): SemesterDates[] {
  return (list ?? []).map((s) => {
    const start = dayOf(s.startDate);
    const end = dayOf(s.endDate);
    const planned = dayOf(s.classWorkPlannedEnd);
    return { ...(planned ? { classWorkPlannedEnd: planned } : {}), semester: s.semester, start, end, classWorkStart: dayOf(s.classWorkStart) || start, classWorkEnd: dayOf(s.classWorkEnd) || end, ...(s.academicYear ? { academicYear: s.academicYear } : {}) };
  }).filter((s) => s.start && s.end);
}

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function toStored(list: SemesterDates[]) {
  return list.map((s) => ({
    semester: s.semester, startDate: asDate(s.start), classWorkStart: asDate(s.classWorkStart), classWorkEnd: asDate(s.classWorkEnd), endDate: asDate(s.end),
    ...(s.classWorkPlannedEnd ? { classWorkPlannedEnd: asDate(s.classWorkPlannedEnd) } : {}),
    ...(s.academicYear ? { academicYear: s.academicYear } : {}),
  }));
}

/**
 * What a save writes for a course-year: the new list (academic years stamped) and, when finished semesters drop
 * out of it, the history with them added (`pastSemesters` undefined = history unchanged, nothing to write).
 */
export function planSemesterWrite(
  existing: { semesters?: StoredSemester[] | null; pastSemesters?: StoredSemester[] | null } | null | undefined,
  next: SemesterDates[],
  currentSessionLabel?: string | null,
  today: string = istDay(new Date()),
) {
  const stored = fromStored(existing?.semesters);
  const past = fromStored(existing?.pastSemesters);
  const semesters = stampAcademicYears(next, stored, currentSessionLabel);
  const archived = supersededSemesters(stored, semesters, past, today);
  return { semesters: toStored(semesters), pastSemesters: archived.length ? toStored([...past, ...archived]) : undefined, archived };
}

/** Roman-style class label for a continuous semester number: 5 -> "III-I", 6 -> "III-II" (2 semesters a year). */
export function semesterLabel(semester: number): string {
  const year = Math.ceil(semester / 2);
  const part = semester % 2 === 1 ? "I" : "II";
  return `${["", "I", "II", "III", "IV", "V", "VI"][year] ?? year}-${part}`;
}
