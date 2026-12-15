// THE semester rule: where a course-year stands on a date, from its four semester dates
// (lib/college/semesterDates.ts). Every attendance / timetable / teaching-load / workload check asks here - never
// re-derive phases from the raw dates elsewhere.
//
//   SETUP         no semester running (after one's Semester End, before the next's Start). Nothing is live;
//                 the next semester's timetable and teaching assignments are prepared (`upcoming`).
//   OPENED        Semester Start .. the day before Class-Work Start. Attendance posting open; no class days yet.
//   CLASS_WORK    Class-Work Start .. Class-Work End. Timetable, teaching load, workload, adjustments, substitutes live.
//   POSTING_ONLY  the day after Class-Work End .. Semester End. Everything stopped except attendance posting /
//                 corrections for class days of this semester.
//   NONE          the course-year has no semester dates at all: no semester concept, callers keep their old
//                 behaviour (the null-tolerant convention of lib/college/semester.ts).
//
// After the Semester End the semester is history (kept, read-only); the next one starts fresh.
// Dates are IST calendar days. Pure.

import { displayDate } from "@/lib/college/academicSession";
import { fromStored, istDay, type SemesterDates, type StoredSemester } from "@/lib/college/semesterDates";
import { semLabel } from "@/lib/academic/format";

export type SemesterPhase = "NONE" | "SETUP" | "OPENED" | "CLASS_WORK" | "POSTING_ONLY";

export interface SemesterState {
  phase: SemesterPhase;
  /** The semester whose Semester Start .. End holds the date (OPENED / CLASS_WORK / POSTING_ONLY). */
  current: SemesterDates | null;
  /** The next semester to start after the date. */
  upcoming: SemesterDates | null;
  /** The last semester that ended before the date (past years included). */
  previous: SemesterDates | null;
}

type TimingLike = { year?: number | null; semesters?: StoredSemester[] | null; pastSemesters?: StoredSemester[] | null } | null | undefined;

// fromStored per timing object, once (these checks run per slot / per period in hot loops).
const parsed = new WeakMap<object, { live: SemesterDates[]; all: SemesterDates[] }>();
/** "2-1" when the timing knows its year, else the plain number (as before). */
const sl = (timing: TimingLike, n: number) => (timing?.year ? semLabel(n, timing.year) : String(n));

function lists(timing: TimingLike) {
  if (!timing) return { live: [], all: [] };
  let hit = parsed.get(timing);
  if (!hit) {
    const live = fromStored(timing.semesters);
    hit = { live, all: [...fromStored(timing.pastSemesters), ...live] };
    parsed.set(timing, hit);
  }
  return hit;
}

const dayKey = (d: Date | string) => (typeof d === "string" ? d : istDay(d));

export function semesterState(timing: TimingLike, at: Date | string = new Date()): SemesterState {
  const { live, all } = lists(timing);
  if (live.length === 0) return { phase: "NONE", current: null, upcoming: null, previous: null };
  const day = dayKey(at);
  const current = live.find((s) => s.start <= day && day <= s.end) ?? null;
  const upcoming = [...live].filter((s) => s.start > day).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
  const previous = [...all].filter((s) => s.end < day).sort((a, b) => b.end.localeCompare(a.end))[0] ?? null;
  const phase: SemesterPhase = !current ? "SETUP"
    : day < current.classWorkStart ? "OPENED"
    : day <= current.classWorkEnd ? "CLASS_WORK"
    : "POSTING_ONLY";
  return { phase, current, upcoming, previous };
}

/**
 * The semester whose timetable, teaching assignments, teaching load and workload are the "current" ones on a
 * date: the running semester (final once class work ends), or in SETUP the next one being prepared. Null when
 * there is none to show (NONE, or every semester has ended and no next one is set).
 */
export function workingSemester(state: SemesterState): SemesterDates | null {
  if (state.phase === "NONE") return null;
  return state.current ?? state.upcoming;
}

/** True only in CLASS_WORK: the timetable runs, periods happen, adjustments and substitutes apply. */
export const classesRunning = (state: SemesterState) => state.phase === "CLASS_WORK";

/** The semester a date is a class day of (Class-Work Start .. End, past years included), or null. */
export function classDaySemester(timing: TimingLike, date: Date | string): SemesterDates | null {
  const day = dayKey(date);
  return lists(timing).all.find((s) => s.classWorkStart <= day && day <= s.classWorkEnd) ?? null;
}

/**
 * Does a class of this course-year run on `date`? Used by every "who is busy / which periods fall in this range"
 * reader that works per date (Free Faculty, Invigilation, leave substitutes): the exam weeks after Class-Work End
 * and the days between semesters have no classes, so nobody is busy and no cover is needed. With no semester dates
 * (NONE) or no timing the answer is true - the old behaviour. A slot tagged with another semester or academic
 * year than the date's class-day semester does not run.
 */
export function classRunsOn(timing: TimingLike, date: Date | string, slotSemester?: number | null, slotAcademicYear?: string | null): boolean {
  if (semesterState(timing, date).phase === "NONE") return true;
  const sem = classDaySemester(timing, date);
  if (!sem) return false;
  if (slotSemester != null && slotSemester !== sem.semester) return false;
  return !slotAcademicYear || !sem.academicYear || slotAcademicYear === sem.academicYear;
}

export type PostingRefusal = "NO_SEMESTER" | "NOT_A_CLASS_DAY" | "OTHER_SEMESTER" | "FUTURE_DATE";
export type PostingCheck = { ok: true } | { ok: false; reason: PostingRefusal; message: string };

/**
 * May attendance be posted (or corrected) TODAY for a class held on `classDate`? Only while a semester is
 * running (Semester Start .. End) and only for a class day of that same semester, up to today. NONE = no
 * semester rule (the callers' other rules still apply).
 */
export function attendancePostingCheck(timing: TimingLike, classDate: Date | string, today: Date | string = new Date()): PostingCheck {
  const state = semesterState(timing, today);
  if (state.phase === "NONE") return { ok: true };
  const day = dayKey(classDate);
  if (day > dayKey(today)) return { ok: false, reason: "FUTURE_DATE", message: "Attendance can't be posted for a future date." };
  const sem = state.current;
  if (!sem) {
    const next = state.upcoming;
    return {
      ok: false, reason: "NO_SEMESTER",
      message: state.previous
        ? `Attendance posting for Semester ${sl(timing, state.previous.semester)} closed on ${displayDate(state.previous.end)}.${next ? ` Semester ${sl(timing, next.semester)} starts on ${displayDate(next.start)}.` : ""}`
        : `No semester is running.${next ? ` Semester ${sl(timing, next.semester)} starts on ${displayDate(next.start)}.` : ""}`,
    };
  }
  if (day < sem.start || day > sem.end) {
    return { ok: false, reason: "OTHER_SEMESTER", message: `That date is not in Semester ${sl(timing, sem.semester)} (${displayDate(sem.start)} to ${displayDate(sem.end)}). Attendance of an earlier semester can't be changed.` };
  }
  if (day < sem.classWorkStart || day > sem.classWorkEnd) {
    return { ok: false, reason: "NOT_A_CLASS_DAY", message: `Classes of Semester ${sl(timing, sem.semester)} run from ${displayDate(sem.classWorkStart)} to ${displayDate(sem.classWorkEnd)}; that date is not a class day.` };
  }
  return { ok: true };
}

/** A stored item's semester tags: a timetable slot / draft (`semester`) or teaching assignment (`timetableSemester`). */
export interface SemesterTagged { semester?: number | null; academicYear?: string | null }

/**
 * Whether an item belongs to the working semester (see workingSemester). NONE = everything matches (no semester
 * concept). Otherwise strict: an item with no semester tag is history, never current - untagged records are
 * tagged by scripts/backfill-semester-tags.mjs, which must run before callers switch to this check. The academic
 * year is compared when both sides carry one (assignments did not until now).
 */
export function isCurrentSemesterItem(item: SemesterTagged, state: SemesterState): boolean {
  if (state.phase === "NONE") return true;
  const working = workingSemester(state);
  if (!working || item.semester == null) return false;
  if (item.semester !== working.semester) return false;
  return !item.academicYear || !working.academicYear || item.academicYear === working.academicYear;
}
