import type { Firestore } from "firebase-admin/firestore";
import type { Course, CourseYearTiming, Department } from "@/types";
import { inheritedTimingCourseId } from "@/lib/timetable/sharedYearTiming";
import { fromStored, istDay as istDateKey } from "@/lib/college/semesterDates";
import { displayDate } from "@/lib/college/academicSession";
import { semesterState } from "@/lib/college/semesterPhase";

function toJsDate(v: unknown): Date | null {
  const ts = v as { toDate?: () => Date } | undefined;
  return ts?.toDate ? ts.toDate() : v instanceof Date ? v : null;
}

// Compared as IST calendar days ("YYYY-MM-DD"), never the machine's local day: on Vercel (UTC) the local day
// lagged IST until 05:30, so a semester started / ended 5.5 hours late. Stored dates are UTC midnight (or, on
// older records, IST midnight) - istDateKey gives the intended day for both.
function withinRange(date: Date, start: Date, end: Date): boolean {
  const d = istDateKey(date);
  return d >= istDateKey(start) && d <= istDateKey(end);
}

// The semester whose Semester Start .. Semester End holds `date` exactly - null when none does (or none are
// configured). For history lookups ("which semester did this date belong to"); for "what is current" use
// resolveCurrentSemester below.
export function semesterOnDate(
  timing: Pick<CourseYearTiming, "semesters"> | null | undefined,
  date: Date = new Date()
): number | null {
  const semesters = timing?.semesters ?? [];
  for (const s of semesters) {
    const start = toJsDate(s.startDate);
    const end = toJsDate(s.endDate);
    if (start && end && withinRange(date, start, end)) return s.semester;
  }
  return null;
}

// Stands for "this course-year has semesters configured, every one of them has ended and no next one is set":
// no semester number can equal it, so matchesCurrentSemester keeps only items that carry no semester tag at all.
// Never stored - see writableSemester.
export const SEMESTERS_ENDED = -1;

// THE "which semester is current" for a course-year (the working semester of lib/college/semesterPhase.ts):
//   - one is running (Semester Start .. Semester End) -> that one, through class work and posting-only
//   - between two, or before the first -> the NEXT one to start: its timetable / teaching assignments are the ones
//     being prepared, and the finished semester's never come back (it is history)
//   - every semester has ended, none next -> SEMESTERS_ENDED (nothing tagged is current: the reset state)
//   - no semesters configured (or no timing) -> null, "no semester concept" (everything matches, as always)
// Until 2026-12 a gap returned null, i.e. "everything matches" - how a finished semester's slots and
// attendance periods stayed live during the exam weeks.
export function resolveCurrentSemester(
  timing: Pick<CourseYearTiming, "semesters"> | null | undefined,
  date: Date = new Date()
): number | null {
  const semesters = timing?.semesters ?? [];
  if (semesters.length === 0) return null;
  const running = semesterOnDate(timing, date);
  if (running !== null) return running;
  const today = istDateKey(date);
  let upcoming: { semester: number; start: string } | null = null;
  for (const s of semesters) {
    const start = toJsDate(s.startDate);
    if (!start) continue;
    const startKey = istDateKey(start);
    if (startKey > today && (!upcoming || startKey < upcoming.start)) upcoming = { semester: s.semester, start: startKey };
  }
  return upcoming ? upcoming.semester : SEMESTERS_ENDED;
}

// The semester a NEW teaching assignment / timetable should be prepared for: the current one, except once its
// class work has ended (posting only) and the next one has dates - then the next, so the HOD / timetable in-charge
// can set it up in the gap before Semester End. No next semester set = the running one, as before.
export function prepareSemester(
  timing: Pick<CourseYearTiming, "semesters"> | null | undefined,
  date: Date = new Date()
): number | null {
  const state = semesterState(timing as never, date);
  if (state.phase === "POSTING_ONLY" && state.upcoming) return state.upcoming.semester;
  return resolveCurrentSemester(timing, date);
}

// A page's default semester pick: the most common prepareSemester of its course-year timings that is one of the
// offered options, else null (the caller keeps its own fallback).
export function defaultPrepareSemester(
  timings: (Pick<CourseYearTiming, "semesters"> | null | undefined)[],
  options: number[],
  date: Date = new Date()
): number | null {
  const count = new Map<number, number>();
  for (const t of timings) {
    const s = prepareSemester(t, date);
    if (s != null && options.includes(s)) count.set(s, (count.get(s) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

// Same answer; kept under its older name for the Teaching Load callers.
export const resolveDisplaySemester = resolveCurrentSemester;

// What a write may stamp on a record: SEMESTERS_ENDED is a matching marker only, never stored - a record made
// while no semester is set stays untagged, exactly as before.
export function writableSemester(semester: number | null): number | null {
  return semester === SEMESTERS_ENDED ? null : semester;
}

// Shared rule for every timetable/draft read or write that needs to decide
// whether an item (a TimetableSlot, a TimetableDraft, ...) belongs to the
// resolved "current" semester:
//   - currentSemester === null (course-year has no semesters configured, or
//     none matches today) - everything matches. This is what keeps a
//     college that's never touched semesters, or a section not yet
//     re-published under the new regime, working exactly as before this
//     feature existed - nothing to filter against.
//   - itemSemester == null (written before this feature existed, or by a
//     course-year that's never had semesters configured) - always matches,
//     never silently hidden by turning semesters on elsewhere.
//   - Otherwise, match only when they're equal - a PRIOR semester's
//     published slots stay in Firestore as history (see publish/route.ts)
//     but drop out of every live view once the next semester starts.
export function matchesCurrentSemester(itemSemester: number | null | undefined, currentSemester: number | null): boolean {
  if (currentSemester === null) return true;
  if (itemSemester === null || itemSemester === undefined) return true;
  return itemSemester === currentSemester;
}

export function filterByCurrentSemester<T extends { semester?: number | null }>(
  items: T[],
  currentSemester: number | null
): T[] {
  return items.filter((i) => matchesCurrentSemester(i.semester, currentSemester));
}

// Either a real configured semester, or a specific Year that has no semester
// concept at all - used by the Student Timetable cascade (Course ->
// Department -> Semester -> Section, see class-leader/timetable page and
// route) to let a Year with an empty `semesters` list still be picked,
// instead of disappearing from an otherwise-mandatory Semester step.
export type SemesterChoice = { kind: "semester"; value: number } | { kind: "fullYear"; year: number };

// Every Semester-step option for a set of candidate Years (typically every
// Year a Course+Department combination actually has a Section for - see
// candidateYears in the Timetable page) - one entry per distinct configured
// semester number across all of them, plus one "Full Year" entry per Year
// that has none configured at all, so it's never silently unreachable.
export function computeSemesterOptions(
  years: number[],
  timingByYear: Map<number, Pick<CourseYearTiming, "year" | "semesters"> | undefined>
): SemesterChoice[] {
  const semesterNumbers = new Set<number>();
  const fullYearYears: number[] = [];
  for (const year of years) {
    const semesters = timingByYear.get(year)?.semesters;
    if (semesters?.length) {
      for (const s of semesters) semesterNumbers.add(s.semester);
    } else {
      fullYearYears.push(year);
    }
  }
  return [
    ...Array.from(semesterNumbers).sort((a, b) => a - b).map((value): SemesterChoice => ({ kind: "semester", value })),
    ...fullYearYears.map((year): SemesterChoice => ({ kind: "fullYear", year })),
  ];
}

// Which Year(s) a picked SemesterChoice resolves to. A "Full Year" choice is
// always exactly the one Year it was offered for. A real semester number can
// resolve to MORE than one Year when two different Years both configure that
// same semester number (e.g. a shared Semester 5 marking the point two
// specializations diverge) - every matching Year is returned, unioned by the
// caller into one combined Section list, rather than picking one arbitrarily.
export function resolveYearsForSemesterChoice(
  years: number[],
  timingByYear: Map<number, Pick<CourseYearTiming, "year" | "semesters"> | undefined>,
  choice: SemesterChoice
): number[] {
  if (choice.kind === "fullYear") return [choice.year];
  return years.filter((year) => timingByYear.get(year)?.semesters?.some((s) => s.semester === choice.value));
}

// Shared doc-id convention for colleges/{id}/timetableDrafts - == sectionId
// when the course-year has no semesters configured (or never did, the still
// very common case), `${sectionId}_sem${semester}` once it does, so building
// Semester 2 never clobbers Semester 1's own in-progress draft. Used by both
// timetable/draft/route.ts and timetable/publish/route.ts.
export function draftDocId(sectionId: string, semester: number | null): string {
  return semester == null ? sectionId : `${sectionId}_sem${semester}`;
}

// A section/assignment routed through the managed-branch flow (e.g.
// "BSM-CSE-A", owned by Computer Science but reached because Basic Science
// Maths manages it for the shared first year) stores the BRANCH's own
// courseId - while the shared year's CourseYearTiming is configured once, on
// the managing department (Basic Science Maths), never on the branch itself.
// An exact (courseId, year) lookup then finds no doc at all even though the
// year is configured exactly where it belongs - see inheritedTimingCourseId's
// own doc-comment, and loadTimetableContext (lib/timetable/loadContext.ts),
// which already applies this same fallback for the Timetable editor. Mirrored
// here so every OTHER caller of this file's resolution functions (Teaching
// Assignments, Class Work Records, Student Attendance History) agrees with
// the Timetable editor about which CourseYearTiming doc actually governs a
// shared-year branch instead of reporting it as unconfigured.
export async function loadEffectiveTiming(
  db: Firestore,
  collegeId: string,
  courseId: string,
  year: number
): Promise<CourseYearTiming | null> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const directSnap = await collegeRef.collection("courseYearTimings").doc(`${courseId}_year${year}`).get();
  if (directSnap.exists) return directSnap.data() as CourseYearTiming;

  const courseSnap = await collegeRef.collection("courses").doc(courseId).get();
  if (!courseSnap.exists) return null;
  const ownCourse = { id: courseSnap.id, ...(courseSnap.data() as object) } as Course;

  const [coursesSnap, deptsSnap] = await Promise.all([
    collegeRef.collection("courses").get(),
    collegeRef.collection("departments").get(),
  ]);
  const courses = coursesSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as Course[];
  const departments = deptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Department & { id: string })[];

  const inheritedId = inheritedTimingCourseId(ownCourse, year, departments, courses);
  if (!inheritedId) return null;
  const inheritedSnap = await collegeRef.collection("courseYearTimings").doc(`${inheritedId}_year${year}`).get();
  return inheritedSnap.exists ? (inheritedSnap.data() as CourseYearTiming) : null;
}

// One-off, single-course-year resolution for routes that don't already have
// loadTimetableContext's full TimetableContext loaded (a plain draft
// GET/PATCH, or a read-only timetable view) - fetches just that one
// CourseYearTiming doc rather than the whole collection (falling back to the
// shared-year manager's, see loadEffectiveTiming). Null when no timing exists
// anywhere for this course-year (same as no semesters configured).
export async function resolveSectionCurrentSemester(
  db: Firestore,
  collegeId: string,
  courseId: string,
  year: number,
  now: Date = new Date()
): Promise<number | null> {
  const timing = await loadEffectiveTiming(db, collegeId, courseId, year);
  if (!timing) return null;
  return writableSemester(resolveCurrentSemester(timing, now));
}

// Shared resolution for any route that lets its caller deliberately pick a
// semester instead of always acting on whatever's live today - Teaching
// Assignments' semester picker (stamping a new assignment, filtering the
// list), the Timetable editor's semester picker (which draft/published slots
// to read or write), and Timetable History (browsing a semester other than
// the current one). Every one of these agrees on the same validation here
// rather than each re-deriving it slightly differently: a requested semester
// must be one this course-year's CourseYearTiming.semesters actually lists -
// never a client-supplied number silently accepted deep inside a write.
// Omitting `requested` falls back to resolveCurrentSemester exactly as
// before this override existed (today's date against the configured
// ranges), so every caller that hasn't been updated to offer a picker keeps
// working unchanged.
export async function resolveRequestedSemester(
  db: Firestore,
  collegeId: string,
  courseId: string,
  year: number,
  requested: number | null | undefined,
  now: Date = new Date(),
  // A write (draft, publish, assignment): a semester whose Semester End has passed is history - read-only.
  opts: { forWrite?: boolean } = {},
): Promise<{ ok: true; semester: number | null; matchSemester: number | null } | { ok: false; error: string }> {
  const timing = await loadEffectiveTiming(db, collegeId, courseId, year);

  if (requested == null) {
    // A write with no semester named = the one being prepared (the next, once class work has ended); reads stay on the working semester.
    // `semester` is what may be stamped on a record (never SEMESTERS_ENDED). `matchSemester` is what a READ filters by: it keeps
    // SEMESTERS_ENDED, which matches only untagged items - the reset state. Filtering a read by `semester` instead turned
    // "every semester has ended" into null = "no semester concept", which matches EVERY semester's slots at once.
    const raw = opts.forWrite ? prepareSemester(timing, now) : resolveCurrentSemester(timing, now);
    if (opts.forWrite && raw === SEMESTERS_ENDED) {
      const prev = semesterState(timing, now).previous;
      return {
        ok: false,
        error: prev
          ? `Semester ${prev.semester} ended on ${displayDate(prev.end)}. Completed semester data is kept as history and can't be changed.`
          : "All configured semesters have ended. Completed semester data is kept as history and can't be changed.",
      };
    }
    return { ok: true, semester: writableSemester(raw), matchSemester: raw };
  }
  const todayKey = istDateKey(now);
  if (opts.forWrite) {
    const pastEntry = fromStored(timing?.pastSemesters).find((x) => x.semester === requested && x.end < todayKey);
    if (pastEntry) {
      return { ok: false, error: `Semester ${requested} ended on ${displayDate(pastEntry.end)}. Its timetable and teaching assignments are kept as history and can't be changed.` };
    }
  }
  const configured = (timing?.semesters ?? []).map((s) => s.semester);
  if (!configured.includes(requested)) {
    return { ok: false, error: "That semester isn't configured for this course-year" };
  }
  if (opts.forWrite) {
    const entry = fromStored(timing?.semesters).find((x) => x.semester === requested);
    if (entry && entry.end < todayKey) {
      return { ok: false, error: `Semester ${requested} ended on ${displayDate(entry.end)}. Its timetable and teaching assignments are kept as history and can't be changed.` };
    }
  }
  return { ok: true, semester: requested, matchSemester: requested };
}
