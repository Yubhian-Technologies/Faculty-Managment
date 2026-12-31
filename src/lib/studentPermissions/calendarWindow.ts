import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { effectiveCalendar, type AcademicCalendar } from "@/lib/college/academicCalendar";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { fromStored } from "@/lib/college/semesterDates";
import { loadAcademicYearConfig, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import type { StudentRecord } from "@/types";

// Which dates a permission request may use: the academic calendar of the students' own course and year. There is no
// other limit on how long one request runs (rules.ts keeps a one-year system ceiling).
//
// Per class (course + year of study):
//   1. its semester dates (CourseYearTiming.semesters, inherited for a shared first year), widened by
//   2. the rows of its Academic Calendar that overlap those semesters (summer internship, vacation and project rows run
//      past the last semester end);
//   3. neither set up: the college's current academic year (Settings > Academic Year).
// Students of several classes: only the dates every one of those calendars has.

export interface DateWindow { from: string; to: string }

/** A semester that has just been moved to history still counts: the longest backdate a college can allow (days). */
const RECENT_PAST_DAYS = 90;

const realDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** First to last of the dates given; null when there is none. */
export function spanOf(dates: readonly string[]): DateWindow | null {
  const real = dates.filter(realDate).sort();
  return real.length ? { from: real[0], to: real[real.length - 1] } : null;
}

const overlaps = (a: DateWindow, b: DateWindow) => a.from <= b.to && b.from <= a.to;

/**
 * One class's window. A calendar counts when it overlaps the semesters (so last year's or next year's does not widen
 * them); with no semester dates, when today falls inside it. Null = nothing is set up for this class.
 */
export function classWindow(semesters: readonly DateWindow[], calendars: readonly DateWindow[], today: string): DateWindow | null {
  const term = spanOf(semesters.flatMap((s) => [s.from, s.to]));
  const relevant = calendars.filter((c) => (term ? overlaps(c, term) : c.from <= today && today <= c.to));
  return spanOf([term, ...relevant].flatMap((w) => (w ? [w.from, w.to] : [])));
}

/** The dates every window has. `from > to` means they share none. Null for an empty list. */
export function commonWindow(windows: readonly DateWindow[]): DateWindow | null {
  if (windows.length === 0) return null;
  return {
    from: windows.map((w) => w.from).sort().at(-1)!,
    to: windows.map((w) => w.to).sort()[0],
  };
}

type ClassOf = Pick<StudentRecord, "year" | "courseId">;

const daysBefore = (key: string, days: number) => new Date(Date.parse(key) - days * 86_400_000).toISOString().slice(0, 10);

/** The window a request for these students must fall inside; null only when even the academic year cannot be read. */
export async function academicDateWindow(db: Firestore, collegeId: string, students: readonly ClassOf[], today: string = istDateKey()): Promise<DateWindow | null> {
  const classes = new Map(students.map((s) => [`${s.courseId ?? ""}|${s.year}`, s]));
  const [calendarSnap, yearConfig] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("academicCalendars").get(),
    loadAcademicYearConfig(db, collegeId),
  ]);
  const calendars = calendarSnap.docs.map((d) => d.data() as AcademicCalendar);
  const academicYear = windowForAcademicYear(yearConfig.currentLabel, yearConfig);
  const recent = daysBefore(today, RECENT_PAST_DAYS);

  const windows = await Promise.all([...classes.values()].map(async ({ courseId, year }) => {
    const timing = courseId ? await loadEffectiveTiming(db, collegeId, courseId, year) : null;
    const semesters = [...fromStored(timing?.semesters), ...fromStored(timing?.pastSemesters).filter((s) => s.end >= recent)];
    const own = calendars
      .filter((c) => c.year === year && !!courseId && !!c.courseIds?.includes(courseId))
      .flatMap((c) => spanOf(effectiveCalendar(c).semesters.flatMap((s) => s.rows.flatMap((r) => [r.from, r.to]))) ?? []);
    return classWindow(semesters.map((s) => ({ from: s.start, to: s.end })), own, today) ?? academicYear;
  }));
  return commonWindow(windows.flatMap((w) => (w ? [{ from: w.from, to: w.to }] : [])));
}
