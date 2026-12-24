import { isOverlaySlot } from "@/lib/timetable/overlay";
import { loadFacultySlots } from "@/lib/timetable/facultySlots";
import type { Firestore } from "firebase-admin/firestore";
import type { CourseYearTiming, DayOfWeek, TimetableSlot } from "@/types";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { afterCollegePeriodOf, isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";
import { loadAfterCollegePeriods } from "@/lib/timetable/afterCollegePeriodsServer";
import { loadEffectiveTiming, resolveCurrentSemester, matchesCurrentSemester } from "@/lib/college/semester";
import { attendancePostingCheck, classDaySemester, semesterState } from "@/lib/college/semesterPhase";
import { substituteDay } from "@/lib/leave/substituteTeaching";
import { periodsHeldBySubstitute } from "@/lib/leave/heldBySubstitute";
import { getNoClassReasonCached, getTimetableDay, sectionsOffOn } from "@/lib/studentAttendance/classDay";

/** Drops the periods of sections a holiday given to their year / branch only closes on dateISO (lib/college/holidayScope.ts). */
async function withoutSectionsOff<T extends { sectionId: string }>(db: Firestore, collegeId: string, dateISO: string, slots: T[]): Promise<T[]> {
  const off = await sectionsOffOn(db, collegeId, dateISO, slots.map((s) => s.sectionId));
  return off.size ? slots.filter((s) => !off.has(s.sectionId)) : slots;
}
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { addMinutesCapped, postingExtraMinutes } from "@/lib/attendance/attendancePosting";
import { effectiveLabBatch, loadLabBatchModes, type LabBatchModes } from "@/lib/students/labBatchMode";
import { sameContinuousClass, type ContinuousClassPeriod } from "@/lib/studentAttendance/continuousClass";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { applyAdjustments, coFacultyHandOver, coFacultyHandOverMessage, type AdjustedFrom, type LegInForce } from "@/lib/classAdjustments/rules";

// Exported for callers that need to map an arbitrary calendar date (not just
// "now") to a DayOfWeek against published timetableSlots - e.g. backfilling
// a historical attendance record's period number from the timetable (see
// class-work-records/route.ts).
export const DAY_BY_JS_DAY: Record<number, DayOfWeek> = {
  1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT",
};

function continuousClassOf(
  slot: TimetableSlot,
  modes: LabBatchModes,
  timing?: { startTime?: string; endTime?: string },
): ContinuousClassPeriod {
  return {
    assignmentId: slot.assignmentId,
    sectionId: slot.sectionId,
    subjectId: slot.subjectId,
    labBatch: effectiveLabBatch(slot.labBatch, modes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot),
    crt: isOverlaySlot(slot),
    electiveBatch: (slot as { electiveBatch?: string }).electiveBatch,
    startTime: timing?.startTime,
    endTime: timing?.endTime,
  };
}

const labModesFor = (db: Firestore, collegeId: string, periods: { slot: TimetableSlot }[]) =>
  loadLabBatchModes(db, collegeId, periods.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId })));

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

// Timetable timings are maintained for the colleges' local calendar, not the
// deployment host's timezone. In particular, a UTC server is 5h30 behind
// India, so Date#getHours()/getDay() would otherwise hide valid classes (and
// reject their attendance) for a large part of every working day.
function collegeNow(now: Date): { date: string; day: DayOfWeek | undefined; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value;
  const dayByWeekday: Record<string, DayOfWeek> = {
    Mon: "MON", Tue: "TUE", Wed: "WED", Thu: "THU", Fri: "FRI", Sat: "SAT",
  };

  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    day: dayByWeekday[value("weekday")],
    minutes: Number(value("hour")) * 60 + Number(value("minute")),
  };
}

// Resolves the clock-time window for one TimetableSlot's period, straight
// from its own CourseYearTiming - never hard-coded - falling back to the
// same numberOfPeriods/periodDurationMinutes formula the Timetable page
// itself falls back to when an HOD hasn't broken a course-year into
// explicit periods yet (see buildGrid.ts's defaultPeriodTimings). Null when
// the course-year has no timing configured at all, the slot's period number
// isn't one of them, OR the slot belongs to a semester that isn't the
// currently active one for its own course-year (see matchesCurrentSemester -
// a faculty member can have same-day/period slots from two different
// semesters once a college turns semesters on, and only the live one should
// ever gate "is this class in session right now").
// Per-call memo of courseYearTimings docs. A faculty's day (or the cron's
// whole-college sweep) resolves many slots that share a course-year; without
// this every slot re-read the same timing doc.
export type TimingCache = Map<string, Promise<CourseYearTiming | null>>;

function loadTiming(
  collegeRef: FirebaseFirestore.DocumentReference,
  timingId: string,
  cache: TimingCache,
): Promise<CourseYearTiming | null> {
  let hit = cache.get(timingId);
  if (!hit) {
    hit = collegeRef.collection("courseYearTimings").doc(timingId).get().then(async (snap) => {
      if (snap.exists) return { id: snap.id, ...snap.data() } as CourseYearTiming;
      // A shared-year branch (e.g. first-year CSE under Basic Science) stores its own courseId on
      // its slots, but the year's timing lives on the managing department - same fallback the
      // Timetable editor uses (see loadEffectiveTiming).
      const m = /^(.+)_year(\d+)$/.exec(timingId);
      if (!m) return null;
      return loadEffectiveTiming(collegeRef.firestore, collegeRef.id, m[1], Number(m[2]));
    });
    cache.set(timingId, hit);
  }
  return hit;
}

// Why an assigned period can be listed but not taken. `lenient` keeps such a
// period (listing only - the attendance window checks stay strict) instead of
// dropping it, so a faculty member still SEES everything assigned to them.
export type UnavailableReason = "NO_TIMING" | "NO_PERIOD" | "OTHER_SEMESTER";

export const UNAVAILABLE_MESSAGES: Record<UnavailableReason, string> = {
  NO_TIMING: "College timings are not set for this course-year - contact the College Office.",
  NO_PERIOD: "This period is not in the course-year's timings - contact the College Office.",
  OTHER_SEMESTER: "This timetable belongs to a semester that is not the current one - contact your HOD.",
};

export async function resolvePeriodWindow(
  collegeRef: FirebaseFirestore.DocumentReference,
  slot: Pick<TimetableSlot, "courseId" | "year" | "periodNumber" | "semester" | "academicYear">,
  cache: TimingCache = new Map(),
  lenient = false,
  // The class date ("YYYY-MM-DD", IST) the period would be held on.
  classDate?: string,
  now: Date = new Date(),
): Promise<{ startTime: string; endTime: string; closeTime: string; unavailableReason?: UnavailableReason; postingClosed?: string } | null> {
  const timingId = `${slot.courseId}_year${slot.year}`;
  const timing = await loadTiming(collegeRef, timingId, cache);
  const unavailable = (unavailableReason: UnavailableReason) =>
    lenient ? { startTime: "", endTime: "", closeTime: "", unavailableReason } : null;
  if (!timing) return unavailable("NO_TIMING");
  // Semester dates (lib/college/semesterPhase.ts): a period is held only on a class day (Class-Work Start .. End)
  // of the slot's own semester; outside class work there is no class at all - no period, no "not posted". Posting
  // for it stays open until that semester's Semester End (postingClosed after). A course-year with no semester
  // dates keeps the old rule: the slot against the semester running now.
  let otherSemester: boolean;
  let postingClosed: string | undefined;
  if (classDate && semesterState(timing, classDate).phase !== "NONE") {
    const classSemester = classDaySemester(timing, classDate);
    if (!classSemester) return null;
    otherSemester = (slot.semester != null && slot.semester !== classSemester.semester)
      || (!!slot.academicYear && !!classSemester.academicYear && slot.academicYear !== classSemester.academicYear);
    const posting = attendancePostingCheck(timing, classDate, now);
    if (!posting.ok) postingClosed = posting.message;
  } else {
    otherSemester = !matchesCurrentSemester(slot.semester, resolveCurrentSemester(timing, now));
  }
  if (otherSemester && !lenient) return null;
  const periods = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  let period = periods.find((p) => p.period === slot.periodNumber);
  // An Honors / Minor period after the college day (College Office > Class Timings): its time is the college's own list,
  // not the course-year's. Looked up only when the course-year has no such period, so a regular class never pays for it.
  if (!period && isAfterCollegePeriod(slot.periodNumber)) {
    const after = afterCollegePeriodOf(await loadAfterCollegePeriods(collegeRef.firestore, collegeRef.id, Number(slot.year)), slot.periodNumber);
    if (after) period = { period: after.period, startTime: after.startTime, endTime: after.endTime };
  }
  if (!period) return unavailable("NO_PERIOD");
  // Attendance for a period stays postable until the course-year's college end
  // time (never earlier than the period's own end) + the college's extra posting time. endTime itself is unchanged:
  // on-time/late and not-posted reporting still measure against the period end.
  const baseClose = timing.collegeEndTime && toMinutes(timing.collegeEndTime) > toMinutes(period.endTime) ? timing.collegeEndTime : period.endTime;
  // Plus the college's extra posting time after college hours (College Admin setting, lib/attendance/attendancePosting.ts).
  const closeTime = addMinutesCapped(baseClose, await postingExtraMinutes(collegeRef.firestore, collegeRef.id));
  return {
    startTime: period.startTime, endTime: period.endTime, closeTime,
    ...(otherSemester ? { unavailableReason: "OTHER_SEMESTER" as const } : {}),
    ...(postingClosed ? { postingClosed } : {}),
  };
}

export interface CurrentPeriodSlot {
  slot: TimetableSlot & { id: string };
  startTime: string; // "HH:MM" 24h, resolved from the slot's own CourseYearTiming
  endTime: string;
}

/**
 * The single published TimetableSlot a faculty member is teaching right now
 * (department/course/year/section/subject, keyed off their own
 * `timetableSlots`), or null when no period covers this exact moment -
 * before/after the working day, a lunch/short break, a day with nothing
 * scheduled, or Sunday.
 */
export async function getCurrentTimetableSlot(
  db: Firestore,
  collegeId: string,
  facultyMemberId: string,
  now: Date = new Date(),
): Promise<CurrentPeriodSlot | null> {
  const { date, day, minutes: nowMinutes } = collegeNow(now);
  if (!day) return null;

  const collegeRef = db.collection("colleges").doc(collegeId);
  const slotsSnap = await collegeRef.collection("timetableSlots")
    .where("facultyId", "==", facultyMemberId)
    .where("day", "==", day)
    .get();
  const ownTodaySlots = slotsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string })
    .filter((s) => s.day === day);

  // Also the periods this person covers today as an approved leave substitute (lib/leave/substituteTeaching.ts):
  // their own subject where they teach that section, else the absent faculty's period (attendance only).
  const sub = await substituteDay(db, collegeId, facultyMemberId, date);
  const ownSlotIds = new Set(ownTodaySlots.map((s) => s.id));
  const subSlots = [...sub.attendanceOnly.filter((s) => !ownSlotIds.has(s.id)), ...sub.ownSubject];
  // Class adjustments in force today (lib/classAdjustments): periods handed away drop out, periods taken over come in.
  const todaySlots = await withoutSectionsOff(db, collegeId, date, applyAdjustments([...ownTodaySlots, ...subSlots], await classAdjustmentLegsOn(db, collegeId, date), facultyMemberId, collegeId));
  if (todaySlots.length === 0) return null;

  const timingCache: TimingCache = new Map();
  for (const slot of todaySlots) {
    const window = await resolvePeriodWindow(collegeRef, slot, timingCache, false, date, now);
    if (!window) continue;
    const start = toMinutes(window.startTime);
    const end = toMinutes(window.endTime);
    if (nowMinutes >= start && nowMinutes < end) {
      return { slot, startTime: window.startTime, endTime: window.endTime };
    }
  }
  return null;
}

export interface FacultyPeriodOnDate {
  slot: TimetableSlot & { id: string };
  startTime: string; // "HH:MM" 24h, resolved from the slot's own CourseYearTiming
  endTime: string;
  closeTime: string; // when posting closes: the year's college end time (>= endTime)
  /** Set on a period taken over through "Adjust / Swap a Class" (the slot carries the taker's own subject). */
  adjustedFrom?: AdjustedFrom;
  /** A leave substitute's period in a section they don't teach: attendance only (no Record of the Class Work). */
  attendanceOnly?: boolean;
  /** Set (with blank/other-semester times) only when listed leniently - see resolvePeriodWindow. */
  unavailableReason?: UnavailableReason;
  /** Posting for this class is closed: its semester ended (lib/college/semesterPhase.ts). The message says when. */
  postingClosed?: string;
}

/**
 * Every published TimetableSlot a faculty member has on an arbitrary calendar
 * date (past, today, or future) - not just "now" (see getCurrentTimetableSlot
 * above). Used by attendance-completion reporting, where a Principal/HOD picks
 * a specific date and needs the faculty's full day, not just whichever single
 * period happens to be in session right now. Sorted by period start time.
 *
 * Each slot is judged against `dateISO`'s own semester (lib/college/semesterPhase.ts): only class days
 * (Class-Work Start .. End) have periods, and an earlier semester's day shows that semester's timetable. A
 * course-year without semester dates keeps the old rule (the semester running now). `semesterOnDate` is kept
 * for callers but no longer changes anything.
 */
export async function getFacultyPeriodsForDate(
  db: Firestore,
  collegeId: string,
  facultyId: string,
  dateISO: string,
  // Pass one cache across many calls (e.g. the cron looping over every
  // faculty in a college) so a shared course-year timing is read once.
  timingCache: TimingCache = new Map(),
  // List periods whose timing/semester can't be resolved too (flagged with unavailableReason).
  // semesterOnDate: judge each slot against the semester that was active ON dateISO, not today
  // (used to correct a past day that belongs to an earlier semester).
  // sharedSlots: take the person's slots from the fleet-shared list (lib/timetable/facultySlots.ts, cleared by every slot
  // writer) instead of the per-day query. For DISPLAY callers only (lists, reports, dashboards); every write gate leaves it off.
  options: { lenient?: boolean; semesterOnDate?: boolean; now?: Date; includeOverlays?: boolean; sharedSlots?: boolean } = {},
): Promise<FacultyPeriodOnDate[]> {
  // Same weekday-from-date convention as class-work-records/route.ts's
  // resolvePeriodNumber - a plain JS Date parsed from "YYYY-MM-DD" components
  // (not `new Date(dateISO)`, which parses as UTC midnight and can land on
  // the wrong local weekday).
  const [y, m, d] = dateISO.split("-").map(Number);
  // A Sunday the Principal made a compensatory class day runs another weekday's
  // timetable; any other Sunday has nothing scheduled.
  const day = DAY_BY_JS_DAY[new Date(y, m - 1, d).getDay()] ?? await getTimetableDay(db, collegeId, dateISO);
  if (!day) return [];
  // No classes that day (a holiday, Classwork Suspended, a students' sem break, not a working day): nothing was
  // due, so dashboards, the completion report and the not-posted counts don't list the timetable as "not posted".
  if (await getNoClassReasonCached(db, collegeId, dateISO)) return [];

  const collegeRef = db.collection("colleges").doc(collegeId);
  const ownSlots: (TimetableSlot & { id: string })[] = options.sharedSlots
    ? await loadFacultySlots(db, collegeId, facultyId)
    : (await collegeRef.collection("timetableSlots")
      .where("facultyId", "==", facultyId)
      .where("day", "==", day)
      .get()).docs.map((s) => ({ id: s.id, ...s.data() }) as TimetableSlot & { id: string });
  const ownDaySlots = ownSlots
    // A CRT overlay (lib/crt) is listed only for callers that ask for it (the marker's own Mark Attendance list); every
    // report, dashboard and not-posted check keeps its old answer because its attendance is kept apart.
    .filter((s) => s.day === day && (options.includeOverlays || !isOverlaySlot(s)));

  // Also the periods this person covers on dateISO as an approved leave substitute (lib/leave/substituteTeaching.ts)
  // - what makes a covering faculty's own "today's classes" list (Mark Attendance, Attendance Completion) show the
  // class they're standing in for: under their OWN subject where they teach that section, else the absent
  // faculty's period, flagged attendanceOnly (no Record of the Class Work needed).
  const sub = await substituteDay(db, collegeId, facultyId, dateISO);
  const ownSlotIds = new Set(ownDaySlots.map((s) => s.id));
  const attendanceOnlyIds = new Set(sub.attendanceOnly.map((s) => s.id));
  const subSlots = [...sub.attendanceOnly.filter((s) => !ownSlotIds.has(s.id)), ...sub.ownSubject];
  // Class adjustments in force on dateISO: a period handed to a colleague leaves this list, one taken over joins it.
  const adjusted = applyAdjustments([...ownDaySlots, ...subSlots], await classAdjustmentLegsOn(db, collegeId, dateISO), facultyId, collegeId);
  const daySlots = await withoutSectionsOff(db, collegeId, dateISO, await activeSlotsOn(db, collegeId, adjusted, dateISO));

  const resolved: FacultyPeriodOnDate[] = [];
  // Judged against dateISO's own semester (an earlier semester's day shows that semester's periods).
  const windows = await Promise.all(daySlots.map((slot) => resolvePeriodWindow(collegeRef, slot, timingCache, options.lenient, dateISO, options.now)));
  daySlots.forEach((slot, i) => {
    const window = windows[i];
    const adjustedFrom = (slot as { adjustedFrom?: AdjustedFrom }).adjustedFrom;
    if (window) resolved.push({ slot, ...window, ...(adjustedFrom ? { adjustedFrom } : {}), ...((attendanceOnlyIds.has(slot.id) && slot.facultyId !== facultyId) || adjustedFrom?.lab ? { attendanceOnly: true } : {}) });
  });
  // Periods without a resolvable time go last.
  const minutesOf = (t: string) => (t ? toMinutes(t) : Number.MAX_SAFE_INTEGER);
  resolved.sort((a, b) => minutesOf(a.startTime) - minutesOf(b.startTime));
  // For continuous multi-period lab blocks (e.g. periods 5, 6, 7), extend every period's
  // posting `closeTime` to the block's final `closeTime` so earlier periods neither lock nor
  // appear as missed / Late Marking while later periods of the same lab are still running.
  // Lab batch settings are read only when some period has a possible neighbour in its block.
  const timed = resolved.filter((p) => p.closeTime);
  const mayContinue = timed.some((a) => timed.some((b) => b.slot.periodNumber === a.slot.periodNumber + 1 && b.slot.sectionId === a.slot.sectionId));
  if (mayContinue) {
    const modes = await labModesFor(db, collegeId, timed);
    // Latest period first, so each one takes the close time its successor already took from the end of the block.
    const backwards = [...timed].sort((a, b) => b.slot.periodNumber - a.slot.periodNumber);
    for (const p of backwards) {
      for (const next of timed) {
        if (next.slot.periodNumber !== p.slot.periodNumber + 1) continue;
        if (!sameContinuousClass(continuousClassOf(p.slot, modes, p), continuousClassOf(next.slot, modes, next))) continue;
        if (toMinutes(next.closeTime) > toMinutes(p.closeTime)) p.closeTime = next.closeTime;
      }
    }
  }
  return resolved;
}

export type PeriodWindowCheck =
  | { ok: true; slot: TimetableSlot & { id: string }; startTime: string; endTime: string }
  // A leave substitute holds this class, so the person covered can't post it (lib/leave/heldBySubstitute.ts).
  | { ok: false; reason: "SUBSTITUTE"; substituteName: string }
  // A co-faculty of this class gave it to a colleague (lib/classAdjustments/rules.ts coFacultyHandOver).
  | { ok: false; reason: "CO_FACULTY_ADJUSTED"; leg: LegInForce }
  // `date` isn't today - a stale/replayed request against an old (or future) session.
  | { ok: false; reason: "WRONG_DATE" }
  // No PUBLISHED timetableSlot puts this exact faculty+assignment on today's
  // weekday at all - timetable was never published for this, or has since
  // been changed/republished to drop it.
  | { ok: false; reason: "NOT_SCHEDULED" }
  // The slot exists today, but the current clock time falls outside its
  // period window (too early, or the period has already ended).
  | { ok: false; reason: "OUTSIDE_WINDOW"; startTime: string; endTime: string; phase: "BEFORE" | "AFTER" }
  // A period IS currently in session for this assignment, but it's a
  // different period number than `expectedPeriodNumber` - e.g. this exact
  // assignment has consecutive periods today (Period 1 then Period 2, same
  // faculty/section/subject) and the caller is trying to save against
  // Period 1's session while Period 2 is the one actually active right now.
  | { ok: false; reason: "PERIOD_MISMATCH"; activePeriodNumber: number };

/**
 * Server-side gate for actually writing attendance: true only when `date` is
 * today AND the PUBLISHED timetable currently puts this exact
 * (facultyMemberId, assignmentId) pair in session, right now. This is the
 * authority the API routes must consult before persisting anything - the
 * client-visible "current period" banner is a convenience, not the source of
 * truth, so a request replayed after a period ends (or crafted for a
 * different assignment/date) is rejected here regardless of what the UI let
 * the faculty click.
 */
export async function checkFacultyPeriodWindow(
  db: Firestore,
  collegeId: string,
  facultyMemberId: string,
  assignmentId: string,
  dateISO: string,
  now: Date = new Date(),
  // Pass the SPECIFIC period a saved session belongs to (see
  // StudentAttendanceSession.periodNumber) when re-validating a save against
  // an already-created session - without this, an assignment with two
  // consecutive periods today (same faculty/section/subject) would let a
  // save against Period 1's session through just because SOME period of
  // this assignment happens to be active right now, even after Period 2 has
  // taken over. Omit when there's no session yet (creating a fresh one just
  // wants whichever period is active right now).
  expectedPeriodNumber?: number,
  // Offline-marked attendance (marked on the phone with no internet, synced later): postable from the period's
  // start until the END of that day instead of the college's closing time - only for requests that say they were
  // marked offline; the session is flagged `markedOffline` so the HOD sees it.
  opts: { untilEndOfDay?: boolean } = {},
): Promise<PeriodWindowCheck> {
  const { date: collegeDate, day, minutes: nowMinutes } = collegeNow(now);
  if (dateISO !== collegeDate) {
    return { ok: false, reason: "WRONG_DATE" };
  }

  if (!day) return { ok: false, reason: "NOT_SCHEDULED" };

  const collegeRef = db.collection("colleges").doc(collegeId);
  const slotsSnap = await collegeRef.collection("timetableSlots")
    .where("facultyId", "==", facultyMemberId)
    .where("assignmentId", "==", assignmentId)
    .where("day", "==", day)
    .get();
  // A single assignment can occupy more than one TimetableSlot on the same
  // day (e.g. a 3-period lab block, or a subject taught twice on the same
  // day) - each period keeps its own doc, so resolve every one of today's
  // and check them all rather than assuming the first result is the one
  // covering "now".
  let todaySlots = slotsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string })
    .filter((s) => s.day === day);

  // Leave substitute (lib/leave/substituteTeaching.ts): a period they cover in a section they teach is posted under
  // their OWN assignment (virtual slot); one in a section they don't teach under the absent faculty's assignment
  // (attendance only). Fresh when the direct query found nothing - a just-approved substitute must not wait on a cache.
  const sub = await substituteDay(db, collegeId, facultyMemberId, dateISO, { fresh: todaySlots.length === 0 });
  if (todaySlots.length === 0) todaySlots = sub.attendanceOnly.filter((s) => s.assignmentId === assignmentId && s.day === day);
  todaySlots = [...todaySlots, ...sub.ownSubject.filter((s) => s.assignmentId === assignmentId && s.day === day)];
  // Class adjustments in force today (fresh - this is the write gate): this assignment's period handed to a
  // colleague can't be posted by its own faculty; a period taken over under this (the taker's own) assignment can.
  const legs = await classAdjustmentLegsOn(db, collegeId, dateISO, { fresh: true });
  const sharedGone = todaySlots.flatMap((s) => { const leg = coFacultyHandOver(s, legs); return leg ? [leg] : []; });
  const wantedGone = sharedGone.find((l) => l.periodNumber === expectedPeriodNumber);
  if (wantedGone) return { ok: false, reason: "CO_FACULTY_ADJUSTED", leg: wantedGone };
  todaySlots = applyAdjustments(todaySlots, legs, facultyMemberId, collegeId, { onlyAssignmentId: assignmentId });
  // A slot scoped to one mid exam is only in force within that mid's teaching stretch (lib/timetable/slotScope.ts).
  todaySlots = await withoutSectionsOff(db, collegeId, dateISO, await activeSlotsOn(db, collegeId, todaySlots, dateISO));
  if (todaySlots.length === 0) return sharedGone.length ? { ok: false, reason: "CO_FACULTY_ADJUSTED", leg: sharedGone[0] } : { ok: false, reason: "NOT_SCHEDULED" };

  const resolved: { slot: TimetableSlot & { id: string }; startTime: string; endTime: string; closeTime: string }[] = [];
  const timingCache: TimingCache = new Map();
  const windows = await Promise.all(todaySlots.map((slot) => resolvePeriodWindow(collegeRef, slot, timingCache, false, dateISO, now)));
  todaySlots.forEach((slot, i) => {
    const window = windows[i];
    if (window) resolved.push({ slot, ...window });
  });
  if (resolved.length === 0) return { ok: false, reason: "NOT_SCHEDULED" };
  // Their own periods a leave substitute holds are the substitute's to mark.
  const held = await periodsHeldBySubstitute(db, collegeId, facultyMemberId, dateISO, resolved.map((r) => r.slot));
  if (held.size > 0) {
    const wanted = resolved.filter((r) => expectedPeriodNumber == null || r.slot.periodNumber === expectedPeriodNumber);
    if (wanted.length > 0 && wanted.every((r) => held.has(r.slot.id))) return { ok: false, reason: "SUBSTITUTE", substituteName: held.get(wanted[0].slot.id)! };
    resolved.splice(0, resolved.length, ...resolved.filter((r) => !held.has(r.slot.id)));
  }
  resolved.sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));

  // Postable from the period's start until the year's college end time. A
  // saved session pins its own period (expectedPeriodNumber); a new one takes
  // the period running now, else the latest one already started.
  const candidates = expectedPeriodNumber != null ? resolved.filter((r) => r.slot.periodNumber === expectedPeriodNumber) : resolved;
  if (candidates.length === 0) return { ok: false, reason: "NOT_SCHEDULED" };
  const closeOf = (r: { closeTime: string }) => (opts.untilEndOfDay ? 24 * 60 : toMinutes(r.closeTime));
  const open = candidates.filter((r) => nowMinutes >= toMinutes(r.startTime) && nowMinutes < closeOf(r));
  const active = open.find((r) => nowMinutes < toMinutes(r.endTime)) ?? open[open.length - 1];
  if (active) {
    return { ok: true, slot: active.slot, startTime: active.startTime, endTime: active.endTime };
  }

  // A later period of a continuous block of this same class (a 3-period lab: P2-P3-P4, one assignment) is marked
  // with the block: Mark Attendance opens the block as ONE session once its first period has started, so P3 / P4
  // may be opened and submitted from then on - not only from their own start time (they used to be refused and the
  // page skipped them, leaving them "not posted").
  if (expectedPeriodNumber != null && candidates.length === 1) {
    const target = candidates[0];
    const step = nowMinutes < toMinutes(target.startTime) ? -1 : nowMinutes >= closeOf(target) ? 1 : 0;
    if (step !== 0) {
      // The faculty member's whole day, not only this assignment: the block's other hours may sit under another
      // assignment of the same class. The batch compared is the one in force, as on Mark Attendance.
      const dayPeriods = await getFacultyPeriodsForDate(db, collegeId, facultyMemberId, dateISO, timingCache, { now, includeOverlays: true });
      const modes = await labModesFor(db, collegeId, [target, ...dayPeriods]);
      let edge = target;
      for (let p = expectedPeriodNumber + step; ; p += step) {
        const linked = dayPeriods.filter((d) => d.slot.periodNumber === p && sameContinuousClass(continuousClassOf(edge.slot, modes, edge), continuousClassOf(d.slot, modes, d)));
        if (linked.length === 0) break;
        if (linked.some((d) => nowMinutes >= toMinutes(d.startTime) && nowMinutes < closeOf(d))) {
          return { ok: true, slot: target.slot, startTime: target.startTime, endTime: target.endTime };
        }
        edge = linked[0];
      }
    }
  }

  // Not postable - report the nearest boundary so the error reads naturally
  // ("hasn't started" vs. "closed at").
  const first = candidates[0];
  const last = candidates[candidates.length - 1];
  if (nowMinutes < toMinutes(first.startTime)) {
    return { ok: false, reason: "OUTSIDE_WINDOW", startTime: first.startTime, endTime: first.endTime, phase: "BEFORE" };
  }
  return { ok: false, reason: "OUTSIDE_WINDOW", startTime: last.startTime, endTime: last.closeTime, phase: "AFTER" };
}

/** Human-readable reason for an API error response, from a failed check above. */
export function periodWindowMessage(check: Exclude<PeriodWindowCheck, { ok: true }>): string {
  switch (check.reason) {
    case "SUBSTITUTE":
      return `${check.substituteName} is taking this class as your substitute.`;
    case "CO_FACULTY_ADJUSTED":
      return coFacultyHandOverMessage(check.leg);
    case "WRONG_DATE":
      return "Attendance can only be marked for the current date.";
    case "NOT_SCHEDULED":
      return "This class is not on your published timetable right now.";
    case "OUTSIDE_WINDOW":
      return check.phase === "BEFORE"
        ? `This period has not started yet (${check.startTime}–${check.endTime}).`
        : `Attendance closed at ${check.endTime}.`;
    case "PERIOD_MISMATCH":
      return `This period has ended - Period ${check.activePeriodNumber} is now in session. Reload to mark its attendance.`;
  }
}
