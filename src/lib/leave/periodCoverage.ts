import { PROGRAMME_LABELS, programmeKindOf } from "@/lib/programmes/rules";
import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { isNonTeachingFaculty } from "@/lib/faculty/facultyGroup";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import { expireSharedPool, readSharedPool, writeSharedPool } from "@/lib/leave/substitutionPool";
import { coFacultyHandOver, isGivenAway, overlaps, pickOwnAssignment, type LegInForce } from "@/lib/classAdjustments/rules";
import { acceptedLegsBetween as acceptedLegsInRange } from "@/lib/classAdjustments/inForce";
import { leavePartOn, partCovers, type LeaveSpan } from "@/lib/leave/leaveDayParts";
import { substitutionInForce, UNDECIDED_LEAVE_STATUSES } from "@/lib/leave/substitutionInForce";
import type { Firestore } from "firebase-admin/firestore";
import { LEGACY_TECHNICAL_DESIGNATIONS } from "@/lib/designations/config";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { notify } from "@/lib/notify";
import { enumerateWorkingDates, isoDateKey, todayISODate } from "@/lib/leave/dayCounter";
import { loadUnavailability, findSubstituteConflicts, describeSubstituteConflict } from "@/lib/leave/availability";
import { loadEffectiveTiming, resolveCurrentSemester, writableSemester, matchesCurrentSemester as slotMatchesCurrentSemester } from "@/lib/college/semester";
import { classRunsOn } from "@/lib/college/semesterPhase";
import { midEndedAssignmentIds, midWindowsOf, slotActiveOn } from "@/lib/timetable/slotScope";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { isFacultyAvailable } from "@/types";
import { periodsOfTiming } from "@/lib/timetable/afterCollege";
import type { DayOfWeek, FacultyMember, TimetableSlot, CourseYearTiming } from "@/types";
import type { LeaveRequest, PeriodSubstitution, StaffAdjustment } from "@/types/leave";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { dmy } from "@/lib/utils";
import { arrangeWithOrders, loadArrangedOrdersSafe } from "@/lib/faculty/facultyOrder";
import { loadClassCalendar, noClassReason, sectionsOffOn } from "@/lib/studentAttendance/classDay";
import { isLabSubjectType } from "@/lib/students/labBatchMode";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { loadManySectionSlots } from "@/lib/students/sectionWeekStore";

/** A CRT overlay runs only between its dates when it has them (lib/crt); outside them it is not on the timetable. */
const inCrtDates = (s: Pick<TimetableSlot, "activeFrom" | "activeTo">, date: string) => (!s.activeFrom || date >= s.activeFrom) && (!s.activeTo || date <= s.activeTo);

// Resolves, for a batch of TimetableSlots spanning possibly many course-years,
// which ones belong to the currently-live semester/session - the same "no
// stale history" rule every actual timetable read already applies (see
// timetable-slots/route.ts), needed here too since a section that reused the
// same day/period/subject placement in an earlier semester/session would
// otherwise let that OLD slot's id shadow the current one below.
async function filterToCurrentSlots(
  db: Firestore,
  collegeId: string,
  slots: (TimetableSlot & { id: string })[]
): Promise<(TimetableSlot & { id: string })[]> {
  return (await loadCurrentSlots(db, collegeId, slots)).slots;
}

// Same filter, plus each course-year's timing (read once here, not again by the callers) so a per-date check
// (resolveRequiredPeriods: classRunsOn) needs no second read.
async function loadCurrentSlots(
  db: Firestore,
  collegeId: string,
  slots: (TimetableSlot & { id: string })[]
): Promise<{ slots: (TimetableSlot & { id: string })[]; timingOf: (courseId: string, year: number) => CourseYearTiming | null }> {
  const distinctCourseYears = new Map<string, { courseId: string; year: number }>();
  for (const s of slots) distinctCourseYears.set(`${s.courseId} ${s.year}`, { courseId: s.courseId, year: s.year });
  // All course-years at once: a whole college's day of slots spans dozens of them, and resolving them one after
  // another (each a timing read, sometimes two) is what made the substitute list take ~25 s.
  const [currentAcademicYear, semesters] = await Promise.all([
    resolveCollegeAcademicYear(db, collegeId),
    Promise.all([...distinctCourseYears].map(async ([key, { courseId, year }]) =>
      [key, await loadEffectiveTiming(db, collegeId, courseId, year)] as const)),
  ]);
  const timings = new Map<string, CourseYearTiming | null>(semesters);
  const semesterByCourseYear = new Map<string, number | null>([...timings].map(([k, t]) => [k, t ? writableSemester(resolveCurrentSemester(t)) : null]));
  return {
    slots: slots.filter((s) =>
      matchesCurrentAcademicYear(s.academicYear, currentAcademicYear) &&
      slotMatchesCurrentSemester(s.semester, semesterByCourseYear.get(`${s.courseId} ${s.year}`) ?? null)
    ),
    timingOf: (courseId, year) => timings.get(`${courseId} ${year}`) ?? null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Bridges the Leave module to the Timetable module (see CLAUDE.md's "College
// Hiring Pipeline" note that these two are otherwise unconnected). Given a
// teaching faculty member and a leave date range, this resolves which of
// their TimetableSlots fall on working days in that range ("required
// periods"), and for each one, who in their own department is free to cover
// it (not already teaching that day/period anywhere, and not themselves on
// approved leave that date).
// ─────────────────────────────────────────────────────────────────────────────

function dayOfWeekFromDate(d: Date): DayOfWeek | null {
  const map: Record<number, DayOfWeek> = { 1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT" };
  return map[d.getDay()] ?? null; // Sunday (0) never appears - enumerateWorkingDates already excludes it
}

// The Monday..Saturday date keys of the week containing `anchorISO`, plus
// the same six days of the `extraWeeks` weeks that follow - feeds the weekly
// timetable grid's substitution overlay (see getActiveSubstitutionsForDates
// and its 3 callers: teaching-assignments, timetable-slots, student/me/
// timetable routes). Each TimetableSlot occurs on exactly one fixed weekday,
// so within a single week it maps to exactly one calendar date - a Wednesday
// slot's substitute (if any) always comes from Wednesday's date in whichever
// week is being displayed. Previously these routes only checked TODAY's
// date, so a weekly grid showing Mon-Sat correctly overlaid a substitute
// onto today's own cell but left every OTHER day of that same week (already
// past, or still to come, within an approved leave/extension spanning
// several days) silently showing the original faculty instead.
//
// Every timetable grid now offers date navigation (a calendar picker, see
// the pages under src/app/(dashboard)/**/timetable*), so `anchorISO`
// defaults to today but a caller can pass whichever date the viewer has
// navigated to - and `extraWeeks` defaults to 0 (this exact week only): a
// substitution shows only on the day it's actually dated for, never
// borrowed from a later week and displayed under the wrong date. A caller
// that still wants the old "peek ahead" behavior (none currently do) can
// pass extraWeeks > 0 - getActiveSubstitutionsForDates would then pick the
// SOONEST matching date per slot if more than one week's worth is passed in.
export function currentWeekDateKeys(anchorISO: string = todayISODate(), extraWeeks = 0): string[] {
  // Parsed as Y/M/D rather than run through `new Date(anchorISO)` (which
  // reads an unqualified "YYYY-MM-DD" as UTC midnight) and NEVER defaulted
  // to a bare `new Date()` here - todayISODate() is already anchored to
  // Asia/Kolkata specifically to dodge the bug this file's own dayCounter.ts
  // documents: a UTC-run server's raw "now" reports the previous calendar
  // day for the first ~5.5h of every India day, which would silently pick
  // the wrong Monday and misalign this week's dates against the ones
  // already stored on approved PeriodSubstitutions.
  const [y, m, d] = anchorISO.split("-").map(Number);
  const anchor = new Date(y, m - 1, d);
  const day = anchor.getDay(); // 0=Sun..6=Sat
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + mondayOffset);
  const keys: string[] = [];
  for (let w = 0; w <= extraWeeks; w++) {
    for (let i = 0; i < 6; i++) {
      keys.push(isoDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + w * 7 + i)));
    }
  }
  return keys;
}

export { substitutionInForce, UNDECIDED_LEAVE_STATUSES };

export interface RequiredPeriod {
  date: string;
  day: DayOfWeek;
  periodNumber: number;
  timetableSlotId: string;
  sectionId: string;
  sectionName?: string;
  courseId?: string;
  // The course's short code ("BTECH"), resolved from courseId. Shown instead
  // of the full course name wherever a period has to identify itself in a
  // card narrow enough to hold three of them side by side.
  courseCode?: string;
  // Needed alongside courseId to look up this period's own CourseYearTiming
  // (id `${courseId}_year${year}`) for startTime/endTime below.
  year?: number;
  // Which of the course-year's semesters this slot sits in (TimetableSlot.
  // semester). Null/absent on slots published before that field existed.
  semester?: number | null;
  subjectId: string;
  subjectName: string;
  // The subject's own short mnemonic - Subject.shortCode where someone has
  // filled it in, else the formal `code`. Absent when the subject doc is
  // gone, in which case callers fall back to subjectName.
  subjectCode?: string;
  // This period's clock time ("HH:MM"), resolved from its course-year's
  // CourseYearTiming (explicit periods[] if the HOD broke it down, else the
  // same defaultPeriodTimings formula the timetable grid itself falls back
  // on - see resolveRequiredPeriods). Absent when no CourseYearTiming exists
  // at all for that course-year yet.
  startTime?: string;
  endTime?: string;
  /** A period handed to this person through Work Adjustments (an ACCEPTED class adjustment) - they teach it that
   *  day, so it needs cover too. `subjectName` is then what they teach in it (their own subject). */
  takenFrom?: { facultyId: string; facultyName: string; subjectName: string };
  /** A lab period of the applicant: the substitute takes that lab and batch, attendance only - never their own
   *  subject (lib/leave/substituteTeaching.ts). */
  isLab?: boolean;
  /** The applicant's counselling period: the substitute takes the applicant's counselling students, attendance only. */
  isCounselling?: boolean;
  /** A Honors / Minor class: students of several sections, so no section's faculty come first for it. */
  programme?: "HONORS" | "MINOR";
  /** Set when the applicant teaches this subject to several sections in this one period (an elective): every section's
   *  own period, this one included. It is one class, so it asks for one substitute, saved against each of them. */
  classSlots?: RequiredPeriod[];
}

/** One entry per class to cover: the same subject in the same date + period across several sections becomes one. */
function mergeParallelSections(required: RequiredPeriod[]): RequiredPeriod[] {
  const groups = new Map<string, RequiredPeriod[]>();
  for (const p of required) {
    const own = p.takenFrom || p.isCounselling || !p.subjectId;
    const key = own ? `${p.date}|slot|${p.timetableSlotId}` : `${p.date}|${p.periodNumber}|${p.subjectId}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()].flatMap((members) => {
    // A Honors / Minor class is named by what it is, not by its students' sections.
    const kind = programmeKindOf(members[0].programme);
    if (kind) return [{ ...members[0], sectionName: PROGRAMME_LABELS[kind], ...(members.length > 1 ? { classSlots: members } : {}) }];
    // Two slots of ONE section (lab batches) are not this case - left as they were.
    if (members.length < 2 || new Set(members.map((m) => m.sectionId)).size !== members.length) return members;
    const names = [...new Set(members.map((m) => m.sectionName).filter(Boolean))].join(", ");
    return [{ ...members[0], sectionName: names || undefined, classSlots: members }];
  });
}

/** ACCEPTED class-adjustment legs on each date of [from, to] (one single-field range query). A failed read gives
 *  none, so the leave form still works as it did before adjustments were counted. */
async function acceptedLegsBetween(db: Firestore, collegeId: string, from: string, to: string): Promise<Map<string, LegInForce[]>> {
  try {
    return await acceptedLegsInRange(db, collegeId, from, to);
  } catch (err) {
    console.error("[periodCoverage] class adjustments", err);
  }
  return new Map<string, LegInForce[]>();
}

export interface SubstituteCandidate {
  facultyId: string;
  facultyName: string;
  /** Shown beside the name in every substitute picker - candidates now span
   *  the whole college, so two colleagues can share a name and the department
   *  is what tells them apart. */
  facultyDepartment: string;
  /** Set when they teach this period's section and it is not a lab: as a leave substitute they teach this (their own)
   *  subject there; otherwise they mark attendance only (lib/leave/substituteTeaching.ts). */
  ownSubject?: string;
  /** They teach this very class with the requester in this period (a shared lab: same section + subject) - busy in
   *  the timetable only because they are already there, so they are offered (first). */
  coTeaching?: boolean;
  /** The co-teaching is CRT: one of the two runs CRT in this class in this period (the CRT trainer for the subject
   *  faculty, or the subject faculty for the trainer). Always with `coTeaching`. */
  crtInClass?: boolean;
  /** Which list they belong to in the picker: 1 = teaches this section (free now), 2 = the requester's own department,
   *  3 = another department. The picker offers the lowest tier that has anyone, so the usual choice comes first and
   *  other departments appear only when nobody nearer is free. */
  tier?: 1 | 2 | 3;
  /** In the requester's own department (a tier 1 person can be too): the picker's department list. */
  sameDepartment?: boolean;
}

export interface PeriodCoverageEntry extends RequiredPeriod {
  candidates: SubstituteCandidate[];
  /** A second faculty who has these very students in this period (and is free): no arrangement is needed - they are
   *  filled in as the cover and are not asked to accept. */
  coFaculty?: { facultyId: string; facultyName: string };
}

// Every TimetableSlot this faculty member teaches, expanded across the
// working dates of [fromDate, toDate]. Empty for a non-teaching requester
// (no slots) or a range that happens to fall entirely on non-working days.
export async function resolveRequiredPeriods(
  db: Firestore,
  collegeId: string,
  facultyMemberId: string,
  fromDate: Date,
  toDate: Date,
  holidayDates: Set<string>,
  span?: Omit<LeaveSpan, "fromDate" | "toDate">,
  legsRead?: Promise<Map<string, LegInForce[]>>,
): Promise<RequiredPeriod[]> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const workingDates = enumerateWorkingDates(fromDate, toDate, holidayDates);
  if (workingDates.length === 0) return [];
  // Work Adjustments in force on those dates: a period this person handed away needs no cover, nor does a shared
  // theory class their co-faculty handed away (coFacultyHandOver); one handed TO them does (they teach it that day) -
  // the same reading as their day in Mark Attendance (applyAdjustments).
  const [slotsSnap, legsByDate] = await Promise.all([
    collegeRef.collection("timetableSlots").where("facultyId", "==", facultyMemberId).get(),
    legsRead ?? acceptedLegsBetween(db, collegeId, isoDateKey(workingDates[0]), isoDateKey(workingDates[workingDates.length - 1])),
  ]);
  const rawSlots = slotsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string });
  const { slots, timingOf } = rawSlots.length
    ? await loadCurrentSlots(db, collegeId, rawSlots)
    : { slots: [] as (TimetableSlot & { id: string })[], timingOf: (): CourseYearTiming | null => null };
  const taken = [...legsByDate.values()].flat().filter((l) => l.toFacultyId === facultyMemberId);
  if (slots.length === 0 && taken.length === 0) return [];

  const slotsByDay = new Map<DayOfWeek, (TimetableSlot & { id: string })[]>();
  for (const s of slots) {
    const arr = slotsByDay.get(s.day) ?? [];
    arr.push(s);
    slotsByDay.set(s.day, arr);
  }

  // `holidayDates` holds only the holidays faculty get (the leave-day count). A day the college holds no classes -
  // Classwork Suspended, a students-only holiday, a students' sem break - is still a working day for the faculty
  // member, but has no period to cover, so no substitute is asked for it (and none is left waiting to accept).
  const classCalendar = workingDates.length
    ? await loadClassCalendar(db, collegeId, isoDateKey(workingDates[0]), isoDateKey(workingDates[workingDates.length - 1])).catch(() => null)
    : null;
  const midWindows = await midWindowsOf(db, collegeId, slots);
  const required: RequiredPeriod[] = [];
  // Periods a co-faculty handed away. Decided once the subject types are read below: a lab stays with its faculty.
  const handedOverByCoFaculty = new Set<RequiredPeriod>();
  for (const date of workingDates) {
    const day = dayOfWeekFromDate(date);
    if (!day) continue;
    const dateISO = isoDateKey(date);
    if (classCalendar && noClassReason({ dateISO, ...classCalendar })) continue;
    const dayLegs = legsByDate.get(dateISO) ?? [];
    // A holiday given to some years / branches only: those sections have no period to cover that day.
    const sectionsOff = await sectionsOffOn(db, collegeId, dateISO, (slotsByDay.get(day) ?? []).map((s) => s.sectionId));
    for (const s of slotsByDay.get(day) ?? []) {
      if (isGivenAway(s, dayLegs)) continue;
      if (sectionsOff.has(s.sectionId)) continue;
      // A period tied to one mid is not taught outside that mid's stretch (lib/timetable/slotScope.ts).
      if (!slotActiveOn(s, dateISO, midWindows(s))) continue;
      if (!inCrtDates(s, dateISO)) continue;
      // The exam weeks after Class-Work End and the days between semesters have no period to cover.
      if (!classRunsOn(timingOf(s.courseId, s.year), dateISO, s.semester, s.academicYear)) continue;
      const period: RequiredPeriod = {
        date: dateISO, day, periodNumber: s.periodNumber, timetableSlotId: s.id,
        sectionId: s.sectionId, courseId: s.courseId, year: s.year, semester: s.semester ?? null,
        subjectId: s.subjectId, subjectName: s.subjectName,
        ...(s.counsellorUid ? { isCounselling: true } : {}),
        ...(s.programme ? { programme: s.programme } : {}),
      };
      if (coFacultyHandOver(s, dayLegs)) handedOverByCoFaculty.add(period);
      required.push(period);
    }
    for (const l of dayLegs) {
      if (l.toFacultyId !== facultyMemberId || l.day !== day) continue;
      if (!classRunsOn(timingOf(l.courseId, l.year), dateISO, l.semester ?? null)) continue;
      // Keyed on the giver's slot (so the substitute resolves to that period, as a leave substitute does); the
      // subject shown is the one taught in it - the taker's own.
      required.push({
        date: dateISO, day, periodNumber: l.periodNumber, timetableSlotId: l.slotId,
        sectionId: l.sectionId, sectionName: l.sectionName, courseId: l.courseId, year: l.year, semester: l.semester ?? null,
        subjectId: l.fromSubjectId, subjectName: l.toSubjectName,
        ...(l.startTime ? { startTime: l.startTime } : {}), ...(l.endTime ? { endTime: l.endTime } : {}),
        takenFrom: { facultyId: l.fromFacultyId, facultyName: l.fromFacultyName, subjectName: l.fromSubjectName },
      });
    }
  }
  if (required.length === 0) return required;

  // Section names, course and subject short codes and the period times are independent reads, fetched once per
  // distinct id and all at once. A missing doc simply leaves its value unset; callers fall back to the name they
  // already have rather than showing a gap.
  const sectionIds = Array.from(new Set(required.map((p) => p.sectionId)));
  const courseIds = Array.from(new Set(required.map((p) => p.courseId).filter((v): v is string => !!v)));
  const subjectIds = usableDocIds(new Set(required.map((p) => p.subjectId)));
  const [sectionSnaps, courseSnaps, subjectSnaps] = await Promise.all([
    Promise.all(sectionIds.map((id) => collegeRef.collection("sections").doc(id).get())),
    Promise.all(courseIds.map((id) => collegeRef.collection("courses").doc(id).get())),
    Promise.all(subjectIds.map((id) => collegeRef.collection("subjects").doc(id).get())),
    attachPeriodTimes(collegeRef, required),
  ]);
  const sectionNameById = new Map(
    sectionSnaps.filter((s) => s.exists).map((s) => [s.id, (s.data() as { name?: string } | undefined)?.name])
  );
  const courseCodeById = new Map(
    courseSnaps.filter((d) => d.exists).map((d) => [d.id, (d.data() as { code?: string } | undefined)?.code])
  );
  const subjectCodeById = new Map(
    subjectSnaps.filter((d) => d.exists).map((d) => {
      const data = d.data() as { shortCode?: string; code?: string } | undefined;
      return [d.id, data?.shortCode || data?.code];
    })
  );
  const labSubjectIds = new Set(subjectSnaps.filter((d) => d.exists && isLabSubjectType(d.data()?.type)).map((d) => d.id));
  for (const p of required) {
    if (!p.takenFrom && labSubjectIds.has(p.subjectId)) p.isLab = true;
    p.sectionName = sectionNameById.get(p.sectionId) ?? p.sectionName ?? undefined;
    p.courseCode = (p.courseId ? courseCodeById.get(p.courseId) : undefined) ?? undefined;
    // A taken period's subjectId is the giver's slot subject; its code would name the wrong subject.
    p.subjectCode = p.takenFrom ? undefined : subjectCodeById.get(p.subjectId) ?? undefined;
  }

  const stillTheirs = required.filter((p) => !handedOverByCoFaculty.has(p) || labSubjectIds.has(p.subjectId));

  // A half day (single date, or a range's half-day end) needs cover only for the periods in the half on leave:
  // forenoon = periods starting before 1 PM, afternoon = from 1 PM (lib/leave/leaveDayParts.ts).
  const covered = span && (span.isHalfDay || span.firstDayHalf || span.lastDayHalf)
    ? stillTheirs.filter((p) => partCovers(leavePartOn({ ...span, fromDate: isoDateKey(fromDate), toDate: isoDateKey(toDate) }, p.date), p.startTime))
    : stillTheirs;
  return covered.sort((a, b) => (a.date === b.date ? a.periodNumber - b.periodNumber : a.date.localeCompare(b.date)));
}

// Stamps startTime/endTime onto each period from its own course-year's
// CourseYearTiming, batch-fetched once per distinct courseId+year pair (a
// leave spanning many periods usually repeats just a handful of course-years).
// Falls back to defaultPeriodTimings - the same formula the timetable grid
// itself uses (buildRows in lib/timetable/buildGrid.ts) - whenever an HOD
// hasn't broken a course-year down period-by-period yet, so this never shows
// a blank time just because CourseYearTiming.periods is unset. Silently
// leaves startTime/endTime absent for a period whose course-year has no
// CourseYearTiming doc at all (legacy/incomplete setup) - callers already
// treat a missing time as "hide the time line", not an error.
async function attachPeriodTimes(collegeRef: FirebaseFirestore.DocumentReference, periods: RequiredPeriod[]): Promise<void> {
  const keys = Array.from(new Set(
    periods.filter((p) => p.courseId && p.year != null).map((p) => `${p.courseId}_year${p.year}`)
  ));
  if (keys.length === 0) return;
  const snaps = await Promise.all(keys.map((id) => collegeRef.collection("courseYearTimings").doc(id).get()));
  const timingById = new Map(
    snaps.filter((s) => s.exists).map((s) => [s.id, s.data() as CourseYearTiming])
  );
  for (const p of periods) {
    if (!p.courseId || p.year == null) continue;
    const timing = timingById.get(`${p.courseId}_year${p.year}`);
    if (!timing) continue;
    const pt = periodTimeOf(timing, p.periodNumber);
    if (pt) { p.startTime = pt.startTime; p.endTime = pt.endTime; }
  }
}

/** One period's clock time in a course-year's timing: its explicit periods[], else the grid's own default formula. */
function periodTimeOf(timing: CourseYearTiming, periodNumber: number): { startTime: string; endTime: string } | undefined {
  const pt = periodsOfTiming(timing).find((t) => t.period === periodNumber);
  return pt ? { startTime: pt.startTime, endTime: pt.endTime } : undefined;
}

/** Clock time of every slot, from ITS OWN course-year's timing (one read per distinct course-year). */
async function slotWindows(
  collegeRef: FirebaseFirestore.DocumentReference,
  slots: readonly TimetableSlot[],
): Promise<Map<TimetableSlot, { startTime: string; endTime: string }>> {
  const out = new Map<TimetableSlot, { startTime: string; endTime: string }>();
  const keys = Array.from(new Set(
    slots.filter((s) => s.courseId && s.year != null).map((s) => `${s.courseId}_year${s.year}`)
  ));
  if (keys.length === 0) return out;
  const snaps = await Promise.all(keys.map((id) => collegeRef.collection("courseYearTimings").doc(id).get()));
  const timingById = new Map(snaps.filter((s) => s.exists).map((s) => [s.id, s.data() as CourseYearTiming]));
  for (const s of slots) {
    const timing = s.courseId && s.year != null ? timingById.get(`${s.courseId}_year${s.year}`) : undefined;
    const pt = timing ? periodTimeOf(timing, s.periodNumber) : undefined;
    if (pt) out.set(s, pt);
  }
  return out;
}

// Resolves required periods plus, per period, which same-department teaching
// faculty (excluding the requester) are actually free to cover it - not
// already teaching that day/period in any section, and not themselves on
// approved leave that date. "Free" is evaluated fresh here (not cached from
// an earlier GET), so a pick made on the apply form can still be rejected at
// submission time if something changed in between (someone else got
// scheduled, or the candidate went on leave themselves).
export interface CoverageOptions {
  /** A leave request whose own picks/leave must not count against candidates
   *  (it already exists - e.g. re-picking a declined substitute). */
  excludeRequestId?: string;
  /** A staff adjustment being re-evaluated, same idea. */
  excludeAdjustmentId?: string;
  /** Narrows who may be offered - the Adjustments module limits an HOD to
   *  their own department's faculty. */
  candidateFilter?: (f: FacultyMember) => boolean;
  /** The leave's half days (single-date half day or a range's half-day ends): only periods in the half on leave
   *  need cover. */
  span?: Omit<LeaveSpan, "fromDate" | "toDate">;
}

export async function buildPeriodCoverage(
  db: Firestore,
  collegeId: string,
  facultyMemberId: string,
  department: string,
  fromDate: Date,
  toDate: Date,
  holidayDates: Set<string>,
  opts: CoverageOptions = {}
): Promise<PeriodCoverageEntry[]> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const workingDates = enumerateWorkingDates(fromDate, toDate, holidayDates);
  const days = Array.from(new Set(workingDates.map(dayOfWeekFromDate).filter((d): d is DayOfWeek => !!d)));
  if (days.length === 0) return [];
  // The college-wide reads don't depend on the requester's own periods, so all of them start together with those
  // (each is a round trip or more - run one after another they made the substitute list slow):
  //  - every teaching faculty member in the college, not just the applicant's own department: cover is routinely
  //    arranged across departments (a shared first-year subject especially). `department` still orders the list.
  //    Only the fields used here - a full faculty record carries the whole profile (~1 MB for a college).
  //  - the live slots of the weekdays in the range (a single-field `in`), which make people "busy" then.
  //  - everyone on (or awaiting a decision on) leave, the subject of another adjustment, or already named to cover.
  const settle = <T,>(p: Promise<T>) => { p.catch(() => undefined); return p; };
  const facultyRead = settle(collegeRef.collection("facultyMembers")
    .select("legalName", "honorific", "department", "status", "designation", "userUid", "officeOnly", "employeeCategory").get());
  const slotsRead = settle(collegeRef.collection("timetableSlots").where("day", "in", days).get()
    .then((snap) => filterToCurrentSlots(db, collegeId, snap.docs.map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string }))));
  const unavailabilityRead = settle(loadUnavailability(
    db, collegeId, isoDateKey(workingDates[0]), isoDateKey(workingDates[workingDates.length - 1]),
    { excludeRequestId: opts.excludeRequestId, excludeAdjustmentId: opts.excludeAdjustmentId },
  ));
  const legsRead = acceptedLegsBetween(db, collegeId, isoDateKey(workingDates[0]), isoDateKey(workingDates[workingDates.length - 1]));
  const required = mergeParallelSections(await resolveRequiredPeriods(db, collegeId, facultyMemberId, fromDate, toDate, holidayDates, opts.span, legsRead));
  if (required.length === 0) return [];
  // On each date, who took a period through Work Adjustments (busy then) and who gave theirs away (free then).
  const legsByDate = await legsRead;
  const tookAt = new Set<string>(), gaveAt = new Set<string>();
  for (const [date, legs] of legsByDate) for (const l of legs) {
    tookAt.add(`${date}|${l.periodNumber}|${l.toFacultyId}`);
    gaveAt.add(`${date}|${l.periodNumber}|${l.fromFacultyId}`);
  }

  const [deptFacultySnap, currentSlots, unavailability] = await Promise.all([facultyRead, slotsRead, unavailabilityRead]);
  const groupsOn = await facultyGroupsOn(db, collegeId);

  const eligibleFaculty = deptFacultySnap.docs
    .filter((d) => d.id !== facultyMemberId)
    .map((d) => ({ id: d.id, ...d.data() }) as FacultyMember)
    // Any FacultyMember record is teaching staff now that every real Faculty
    // designation lives in the admin-curated FACULTY Designation Catalog,
    // EXCEPT a not-yet-migrated legacy technical record (see
    // scripts/migrate-technical-staff-to-supporting-staff.mjs).
    .filter((f) => isFacultyAvailable(f.status) && !LEGACY_TECHNICAL_DESIGNATIONS.includes(f.designation))
    // Office-Only Faculty never cover classes (lib/faculty/officeOnly.ts) - also refused on save (the same list).
    .filter((f) => !isNonTeachingFaculty(f, groupsOn))
    .filter((f) => !opts.candidateFilter || opts.candidateFilter(f));

  // Only the LIVE timetable counts as "already teaching then" (filterToCurrentSlots above) - a section's earlier
  // semester/session keeps its slot docs as history, and those used to count too, hiding people who are in fact free.
  // Busy is judged by CLOCK TIME, not period number: every course-year keeps its own bell schedule (VWU: 1st-year
  // period 5 starts 13:50, 2nd-year period 5 starts 13:00), so "period 5" in one is not period 5 in the other - a
  // colleague in a 1st-year lab then was wrongly hidden from a 2nd-year period that ends as that lab starts.
  // Work Adjustments (Swap) already compares times. Where a slot or the period has no known time, the period number
  // is compared as before.
  const windows = await slotWindows(collegeRef, currentSlots);
  // What each person teaches on a day (with its time) - a co-teacher of the requester's own lab (same section +
  // subject) is not really "busy elsewhere".
  const daySlots = new Map<string, { slot: TimetableSlot; periodNumber: number; sectionId: string; subjectId: string; startTime?: string; endTime?: string }[]>();
  for (const s of currentSlots) {
    const k = `${s.day}:${s.facultyId}`;
    const w = windows.get(s);
    daySlots.set(k, [...(daySlots.get(k) ?? []), { slot: s, periodNumber: s.periodNumber, sectionId: s.sectionId, subjectId: s.subjectId, startTime: w?.startTime, endTime: w?.endTime }]);
  }
  const slotById = new Map(currentSlots.map((s) => [s.id, s]));
  // A period tied to a mid that is over (or not yet due) keeps nobody busy.
  const midWindows = await midWindowsOf(db, collegeId, currentSlots);
  const midEnded = await midEndedAssignmentIds(db, collegeId);

  // Who teaches each affected section (current assignments): they'd teach their own subject there as a substitute.
  const ownBySection = new Map<string, Map<string, { subjectId?: string; subjectName?: string; subjectType?: string }[]>>();
  const sectionIds = Array.from(new Set(required.map((r) => r.sectionId).filter(Boolean)));
  for (const ids of chunk(sectionIds, 30)) {
    const snap = await collegeRef.collection("teachingAssignments").where("sectionId", "in", ids).get();
    for (const d of snap.docs) {
      const a = d.data() as { sectionId: string; facultyId?: string; subjectId?: string; subjectName?: string; subjectType?: string; isPast?: boolean };
      if (a.isPast || !a.facultyId || midEnded.has(d.id)) continue;
      const bySub = ownBySection.get(a.sectionId) ?? new Map();
      bySub.set(a.facultyId, [...(bySub.get(a.facultyId) ?? []), a]);
      ownBySection.set(a.sectionId, bySub);
    }
  }

  // A lab of theirs there is never offered for a theory period (lib/leave/substituteTeaching.ts).
  const ownSubjectIds = usableDocIds(new Set([...ownBySection.values()].flatMap((m) => [...m.values()].flat().map((a) => a.subjectId ?? ""))));
  const ownLabIds = new Set((ownSubjectIds.length ? await db.getAll(...ownSubjectIds.map((id) => collegeRef.collection("subjects").doc(id))) : [])
    .filter((s) => isLabSubjectType(s.get("type"))).map((s) => s.id));

  // Each department's arranged faculty order (Arrange Order on Staff Profiles), read once for every period's list.
  const arrangedOrders = await loadArrangedOrdersSafe(db, collegeId);
  const applicantUid = deptFacultySnap.docs.find((d) => d.id === facultyMemberId)?.data().userUid as string | undefined;
  // Two faculty on one class (same section, subject, day, period and elective batch). Whether they also have the same
  // students (not a lab split into batches) is read the way substituteDay reads it.
  const sharing = (mine: TimetableSlot) => currentSlots.filter((t) => !mine.counsellorUid && !t.counsellorUid && !isOverlaySlot(mine) && !isOverlaySlot(t)
    && t.facultyId !== mine.facultyId && t.sectionId === mine.sectionId && t.subjectId === mine.subjectId
    && t.day === mine.day && t.periodNumber === mine.periodNumber && (t.electiveBatch ?? "") === (mine.electiveBatch ?? ""));
  const sharedMine = required.flatMap((p) => {
    const mine = slotById.get(p.timetableSlotId);
    return mine && !p.classSlots && !p.takenFrom && !p.programme && sharing(mine).length ? [mine] : [];
  });
  const modes = sharedMine.length ? await loadLabBatchModes(db, collegeId, sharedMine.map((s) => ({ sectionId: s.sectionId, subjectId: s.subjectId }))) : null;
  const sameStudents = (a: TimetableSlot, b: TimetableSlot) => {
    const batch = (s: TimetableSlot) => effectiveLabBatch(s.labBatch, modes!, s.sectionId, s.subjectId, s.facultyId, s.batchPinned, { day: s.day, periodNumber: s.periodNumber }) ?? "";
    return batch(a) === batch(b);
  };

  return required.map((period) => {
    const mine = slotById.get(period.timetableSlotId);
    // What this person teaches that overlaps this period.
    const teachingThen = (fid: string) => (daySlots.get(`${period.day}:${fid}`) ?? []).filter((x) => slotActiveOn(x.slot, period.date, midWindows(x.slot)) && inCrtDates(x.slot, period.date) && (
      period.startTime && period.endTime && x.startTime && x.endTime
        ? overlaps({ startTime: period.startTime, endTime: period.endTime }, { startTime: x.startTime, endTime: x.endTime })
        : x.periodNumber === period.periodNumber));
    const isBusy = (fid: string) => teachingThen(fid).length > 0;
    // Same class: same section and subject (a shared lab), or CRT running in this class in this period - the CRT
    // trainer is already there for the subject faculty, and the subject faculty for the trainer.
    const sameClassAs = (x: { slot: TimetableSlot; sectionId: string; subjectId: string }) => !!mine && x.sectionId === mine.sectionId
      && (x.subjectId === mine.subjectId || isOverlaySlot(x.slot) || isOverlaySlot(mine));
    const coTeaches = (fid: string) => {
      const theirs = teachingThen(fid);
      return !!mine && theirs.length > 0 && theirs.every(sameClassAs);
    };
    const crtWith = (fid: string) => !!mine && (isOverlaySlot(mine) || teachingThen(fid).some((x) => isOverlaySlot(x.slot)));
    const candidates = eligibleFaculty
      .filter((f) => {
        const at = `${period.date}|${period.periodNumber}|${f.id}`;
        return !(isBusy(f.id) && !gaveAt.has(at) && !coTeaches(f.id)) && !tookAt.has(at);
      })
      .filter((f) =>
        !(f.userUid && unavailability.isUnavailableOn(f.userUid, period.date)) &&
        !unavailability.isCoveringAt(f.id, period.date, period.periodNumber, applicantUid)
      )
      .map((f) => {
        const own = period.isLab || period.isCounselling || period.classSlots || isOverlaySlot({ subjectId: period.subjectId }) ? null : pickOwnAssignment((ownBySection.get(period.sectionId)?.get(f.id) ?? []).filter((a) => !ownLabIds.has(a.subjectId ?? "")));
        // A co-counsellor is offered like a co-teacher, but has their own students - not "already in this class".
        const co = !period.isCounselling && isBusy(f.id) && coTeaches(f.id);
        // Teaches this section - lab and counselling periods included (they have no "own subject" there, but are still the section's people).
        const teachesSection = !period.programme && (!!co || (ownBySection.get(period.sectionId)?.get(f.id)?.length ?? 0) > 0);
        const tier: 1 | 2 | 3 = teachesSection ? 1 : (f.department ?? "") === department ? 2 : 3;
        const sameDepartment = (f.department ?? "") === department;
        return { facultyId: f.id, facultyName: facultyDisplayName(f), facultyDepartment: f.department ?? "", tier, sameDepartment, ...(own?.subjectName ? { ownSubject: own.subjectName } : {}), ...(co ? { coTeaching: true, ...(crtWith(f.id) ? { crtInClass: true } : {}) } : {}) };
      })
      // People who teach the section first (they teach their own subject), then own department - the usual choice
      // stays at the top of a list that now spans the college - then by name within each group.
      .sort((a, b) => {
        const own = (d: string) => (d === department ? 0 : 1);
        return Number(!a.coTeaching) - Number(!b.coTeaching)
          || Number(!a.ownSubject) - Number(!b.ownSubject)
          || own(a.facultyDepartment) - own(b.facultyDepartment)
          || a.facultyDepartment.localeCompare(b.facultyDepartment)
          || a.facultyName.localeCompare(b.facultyName);
      });
    // Same priority groups as above; inside each, a department's people in its arranged order.
    const arrangedCandidates = arrangeWithOrders(candidates, arrangedOrders, (c) => ({
      department: c.facultyDepartment,
      facultyId: c.facultyId,
      group: `${!!c.coTeaching}|${!!c.ownSubject}|${c.facultyDepartment === department}`,
    }));
    const partners = mine && modes && sharedMine.includes(mine) ? sharing(mine).filter((t) => sameStudents(mine, t)) : [];
    const co = arrangedCandidates.find((c) => c.coTeaching && !c.crtInClass && partners.some((t) => t.facultyId === c.facultyId));
    return { ...period, candidates: arrangedCandidates, ...(co ? { coFaculty: { facultyId: co.facultyId, facultyName: co.facultyName } } : {}) };
  });
}

export interface PeriodSubstitutionInput {
  date: string;
  timetableSlotId: string;
  substituteFacultyId: string;
}

export type ValidatePeriodSubstitutionsResult =
  | { ok: true; resolved: PeriodSubstitution[] }
  | { ok: false; error: string };

// "FULL": every required period must have a submitted, valid pick (standard
// leave types - the requester's own submission, see applications/route.ts
// POST). "PARTIAL": submitted picks are optional and may cover any subset of
// the required periods (an "Other" request's HOD adjustment, see
// applications/[id]/route.ts PATCH) - anything not picked is simply left
// uncovered for the HOD/Principal to sort out manually.
export async function validatePeriodSubstitutions(params: {
  db: Firestore;
  collegeId: string;
  facultyMemberId: string;
  department: string;
  fromDate: Date;
  toDate: Date;
  holidayDates: Set<string>;
  submitted: PeriodSubstitutionInput[];
  mode: "FULL" | "PARTIAL";
  coverageOptions?: CoverageOptions;
  /** Stamped on each resolved substitution; leave flows use the default. */
  assignedByOverride?: PeriodSubstitution["assignedBy"];
}): Promise<ValidatePeriodSubstitutionsResult> {
  const { db, collegeId, facultyMemberId, department, fromDate, toDate, holidayDates, submitted, mode, coverageOptions, assignedByOverride } = params;
  const coverage = await buildPeriodCoverage(db, collegeId, facultyMemberId, department, fromDate, toDate, holidayDates, coverageOptions);

  if (mode === "FULL" && coverage.length > 0 && submitted.length !== coverage.length) {
    return { ok: false, error: `Select a substitute for all ${coverage.length} affected period(s) before submitting.` };
  }

  // A class taught to several sections answers to any of its sections' slot ids.
  const byKey = new Map(coverage.flatMap((p) => (p.classSlots ?? [p]).map((m) => [`${m.date}|${m.timetableSlotId}`, p] as const)));
  const resolved: PeriodSubstitution[] = [];
  const seen = new Set<PeriodCoverageEntry>();
  for (const sub of submitted) {
    const period = byKey.get(`${sub.date}|${sub.timetableSlotId}`);
    if (!period) return { ok: false, error: "One of the selected periods is not part of this leave request." };
    if (seen.has(period)) continue;
    seen.add(period);
    const candidate = period.candidates.find((c) => c.facultyId === sub.substituteFacultyId);
    if (!candidate) {
      return {
        ok: false,
        error: `No eligible substitute matches your selection for ${period.subjectName} on ${dmy(period.date)} (period ${period.periodNumber}) - they may already be teaching then or are on leave.`,
      };
    }
    for (const slot of period.classSlots ?? [period]) {
      resolved.push({
        date: slot.date, day: slot.day, periodNumber: slot.periodNumber, timetableSlotId: slot.timetableSlotId,
        sectionId: slot.sectionId, sectionName: slot.sectionName, courseId: slot.courseId,
        subjectId: slot.subjectId, subjectName: slot.subjectName,
        startTime: slot.startTime, endTime: slot.endTime,
        substituteFacultyId: candidate.facultyId, substituteFacultyName: candidate.facultyName,
        assignedBy: assignedByOverride ?? (mode === "FULL" ? "APPLICANT" : "HOD"),
        ...(period.coFaculty?.facultyId === candidate.facultyId ? { coFaculty: true } : {}),
        ...(slot.takenFrom ? { takenFrom: { facultyId: slot.takenFrom.facultyId, facultyName: slot.takenFrom.facultyName } } : {}),
      });
    }
  }

  if (mode === "FULL" && seen.size !== coverage.length) {
    return { ok: false, error: "Select a substitute for every affected period before submitting." };
  }

  // The picks are each individually valid by here - every one came from its own
  // period's candidate list, which already excludes anyone teaching then, on
  // leave, or covering that slot for another request. What that cannot see is
  // the picks colliding with EACH OTHER: two periods sharing a (date,
  // periodNumber) resolve their candidates independently, so the same free
  // person is offered for both, and the de-duplication above is keyed on
  // `date|timetableSlotId`, which those two periods do not share.
  const conflicts = findSubstituteConflicts(resolved);
  if (conflicts.length > 0) {
    return { ok: false, error: describeSubstituteConflict(conflicts[0]) };
  }

  return { ok: true, resolved };
}

export interface DateSubstitution {
  date: string;
  timetableSlotId: string;
  day: DayOfWeek;
  periodNumber: number;
  sectionName?: string;
  subjectName: string;
  substituteFacultyId: string;
  substituteFacultyName: string;
  requesterUid: string;
  requesterName: string;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// Every PeriodSubstitution active on any of the given dates - i.e. from an
// APPROVED leave request whose periodSubstitutions include that exact date -
// across the whole college. Used by timetable read surfaces (section view,
// student view, a faculty's own Teaching Load grid) to show who's
// actually covering a period on a given day instead of the regular weekly
// assignment. Since a TimetableSlot only ever has one fixed weekday, it
// occurs on exactly one calendar date within any single WEEK of the dates
// passed in here (see currentWeekDateKeys) - but that window now spans
// several weeks, so the result is deduped down to one entry per slot before
// returning (soonest date wins - see below) and a caller can still key
// results by `timetableSlotId` alone to override "who teaches this," and/or
// filter by `substituteFacultyId` to find what a given faculty member is
// covering.
//
// A substitution is pinned to the timetableSlot doc that existed at the
// moment the HOD/applicant picked it - but publish/route.ts deletes and
// recreates every GENERATED slot with a brand-new id on each republish, even
// when the same subject stays in the same day/period. That silently orphans
// an already-approved substitution's stored id. So the id below is
// re-resolved against whatever slot currently occupies this section/day/
// period/subject, and only falls back to the originally-stored id if that
// exact placement genuinely no longer exists (the class itself was moved or
// dropped) - which the caller's Map lookup then simply won't match, same as
// before this fix.
// What this costs, and why it is cached: the lookup used to read EVERY approved
// leave the college has ever had, so one call cost as many reads as there are
// leaves on file - and it sits behind the Mark Attendance poll, the nightly
// not-posted sweep (once per faculty) and every student timetable
// view. Two changes keep it cheap without altering what it returns:
//   1. The leave query is bounded by date (only leaves that END on or after the
//      earliest requested date can cover it), so it reads the leaves around "now",
//      not the whole history. Needs the (status, toDate) index; if that index is
//      not deployed yet it falls back to the old full read rather than failing.
//   2. Identical lookups within a few seconds share one result (and one in-flight
//      read), so a burst of polls or a sweep over 1,500 faculty reads once.
// A caller that must see a change immediately (the attendance WRITE gate) passes
// `fresh: true`.
// 2 minutes (was 15 s): every faculty member's "today's classes" (Mark Attendance, check-out, dashboards, the
// not-posted sweep) asks this, and each miss read the whole week's timetable of every covered section - the
// second-largest Firestore read (~3.8K calls, ~620K reads a day). Substitutions change only when a leave / adjustment
// is decided; the attendance WRITE gate still asks `fresh`.
const SUBSTITUTION_CACHE_TTL_MS = 2 * 60_000;
const SUBSTITUTION_CACHE_MAX = 600;
const substitutionCache = new Map<string, { at: number; value: Promise<DateSubstitution[]> }>();

export function invalidateSubstitutionCache(collegeId?: string): void {
  // The shared pool (lib/leave/substitutionPool.ts) goes too: for every server instance, not only this one.
  expireSharedPool(collegeId);
  if (!collegeId) { substitutionCache.clear(); activeRawCache.clear(); return; }
  for (const key of substitutionCache.keys()) if (key.startsWith(`${collegeId}|`)) substitutionCache.delete(key);
  activeRawCache.delete(collegeId);
}

export async function getActiveSubstitutionsForDates(
  db: Firestore,
  collegeId: string,
  dateISOs: string[],
  // `sectionIds`: only these sections' substitutions are resolved (a student's own timetable needs its section's and
  // nobody else's), so the slot read below covers those sections instead of every section with a leave in force.
  // `substituteFacultyId`: only the periods this faculty member covers (what a faculty member's own day needs).
  opts: { fresh?: boolean; sectionIds?: string[]; substituteFacultyId?: string } = {}
): Promise<DateSubstitution[]> {
  const only = opts.sectionIds ? Array.from(new Set(opts.sectionIds)).sort() : null;
  const key = `${collegeId}|${[...dateISOs].sort().join(",")}${only ? `|${only.join(",")}` : ""}${opts.substituteFacultyId ? `|sub:${opts.substituteFacultyId}` : ""}`;
  const now = Date.now();
  if (!opts.fresh) {
    const hit = substitutionCache.get(key);
    if (hit && now - hit.at < SUBSTITUTION_CACHE_TTL_MS) return hit.value;
  }
  const value = loadActiveSubstitutions(db, collegeId, dateISOs, { fresh: opts.fresh, sectionIds: only, substituteFacultyId: opts.substituteFacultyId });
  if (substitutionCache.size >= SUBSTITUTION_CACHE_MAX) {
    for (const [k, v] of substitutionCache) if (now - v.at >= SUBSTITUTION_CACHE_TTL_MS) substitutionCache.delete(k);
    if (substitutionCache.size >= SUBSTITUTION_CACHE_MAX) substitutionCache.clear();
  }
  substitutionCache.set(key, { at: now, value });
  // A failed read must not be served again for the next 2 minutes.
  value.catch(() => { if (substitutionCache.get(key)?.value === value) substitutionCache.delete(key); });
  return value;
}

async function loadApprovedLeaves(collegeRef: FirebaseFirestore.DocumentReference, dateISOs: string[]) {
  const leaves = collegeRef.collection("leaveRequests").where("status", "in", ["APPROVED", "EXPIRED", ...UNDECIDED_LEAVE_STATUSES]);
  if (dateISOs.length === 0) return leaves.get();
  const earliest = [...dateISOs].sort()[0];
  // One day of slack either side: leave dates are stored as instants whose IST/UTC
  // midnight can fall a day off the calendar date being asked about.
  const floor = new Date(`${earliest}T00:00:00Z`);
  floor.setUTCDate(floor.getUTCDate() - 1);
  try {
    return await leaves.where("toDate", ">=", floor).get();
  } catch (err) {
    // 9 = FAILED_PRECONDITION: the (status, toDate) index isn't deployed yet.
    if ((err as { code?: number }).code === 9) {
      console.warn("[periodCoverage] leaveRequests (status,toDate) index missing - falling back to a full read");
      return leaves.get();
    }
    throw err;
  }
}

type ActiveSubstitution = { req: { uid: string; employeeName: string }; sub: PeriodSubstitution };

/** The substitutions in force on these dates as stored (no timetable read), each with whose class it is. */
export async function getSubstitutionEntries(
  db: Firestore, collegeId: string, dateISOs: string[], opts: { fresh?: boolean } = {},
): Promise<(PeriodSubstitution & { requesterUid: string; requesterName: string })[]> {
  return (await loadActiveRawCached(db, collegeId, dateISOs, opts.fresh)).map((a) => ({ ...a.sub, requesterUid: a.req.uid, requesterName: a.req.employeeName }));
}

// The leaves / adjustments in force are the same for every section and every viewer, so ONE pool per college serves
// every caller: all substitution entries dated from POOL_LOOKBACK_DAYS ago onward (a week's timetable, or a faculty
// member's Late Marking days, look back a few days). Callers filter it by date in memory - asking day by day used to
// re-read every approved leave of the college once per day.
const POOL_LOOKBACK_DAYS = 10;
const activeRawCache = new Map<string, { at: number; start: string; value: Promise<ActiveSubstitution[]> }>();

function istDaysAgo(days: number): string {
  const d = new Date(Date.now() + 330 * 60_000 - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function loadActiveRawCached(db: Firestore, collegeId: string, dateISOs: string[], fresh?: boolean): Promise<ActiveSubstitution[]> {
  if (dateISOs.length === 0) return [];
  const wantedStart = [...dateISOs].sort()[0] < istDaysAgo(POOL_LOOKBACK_DAYS) ? [...dateISOs].sort()[0] : istDaysAgo(POOL_LOOKBACK_DAYS);
  const now = Date.now();
  const hit = activeRawCache.get(collegeId);
  let pool: Promise<ActiveSubstitution[]>;
  if (!fresh && hit && now - hit.at < SUBSTITUTION_CACHE_TTL_MS && hit.start <= wantedStart) {
    pool = hit.value;
  } else {
    // Not `fresh`: the pool another server instance built within the last 2 minutes is used (one read of the college's live leaves for
    // the whole fleet); this instance's copy then expires when THAT one does, so the two 2-minute windows never add up.
    const loaded = fresh ? loadActiveRaw(db, collegeId, wantedStart).then((entries) => ({ entries, at: Date.now() })) : loadPoolShared(db, collegeId, wantedStart);
    pool = loaded.then((l) => l.entries);
    const rec = { at: now, start: wantedStart, value: pool };
    activeRawCache.set(collegeId, rec);
    loaded.then((l) => { rec.at = Math.min(l.at, Date.now()); }, () => undefined);
    pool.catch(() => { if (activeRawCache.get(collegeId)?.value === pool) activeRawCache.delete(collegeId); });
  }
  const dateSet = new Set(dateISOs);
  return (await pool).filter((a) => dateSet.has(a.sub.date));
}

/**
 * Starts reading the substitution pool NOW, without waiting for it: a route that will ask for substitutions later (the student
 * timetable views) calls this first, so the pool's lookup runs together with its other cache lookups instead of after them.
 * The later `getActiveSubstitutionsForDates` finds the read already under way. Never throws.
 */
export function prewarmSubstitutions(db: Firestore, collegeId: string, dateISOs: string[]): void {
  void loadActiveRawCached(db, collegeId, dateISOs).catch(() => undefined);
}

/** The shared pool when there is a usable one, else built from Firestore (and shared, in the background). */
async function loadPoolShared(db: Firestore, collegeId: string, wantedStart: string): Promise<{ entries: ActiveSubstitution[]; at: number }> {
  const shared = await readSharedPool(collegeId, wantedStart);
  if (shared) return shared;
  const entries = await loadActiveRaw(db, collegeId, wantedStart);
  const at = Date.now();
  writeSharedPool(collegeId, wantedStart, at, entries);
  return { entries, at };
}

async function loadActiveRaw(db: Firestore, collegeId: string, startISO: string): Promise<ActiveSubstitution[]> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const [snap, adjustmentsSnap] = await Promise.all([
    loadApprovedLeaves(collegeRef, [startISO]),
    collegeRef.collection("staffAdjustments").where("status", "==", "ACTIVE").get(),
  ]);

  // A substitution in force comes either from a leave (APPROVED, or still being
  // decided with the substitute's ACCEPTED period - substitutionInForce) or from an
  // ACTIVE manager-assigned adjustment (the Adjustments module) - either way
  // `requester` is whoever's classes are being covered.
  const active: ActiveSubstitution[] = [];
  const expired: ActiveSubstitution[] = [];
  for (const doc of snap.docs) {
    const r = doc.data() as LeaveRequest;
    if (!r.periodSubstitutions?.length) continue;
    for (const p of r.periodSubstitutions) {
      if (p.date >= startISO && substitutionInForce(r, p)) (r.status === "EXPIRED" ? expired : active).push({ req: { uid: r.uid, employeeName: r.employeeName }, sub: p });
    }
  }
  for (const doc of adjustmentsSnap.docs) {
    const a = doc.data() as StaffAdjustment;
    for (const p of a.periodSubstitutions ?? []) {
      if (p.date >= startISO) active.push({ req: { uid: a.subjectUid, employeeName: a.subjectName }, sub: p });
    }
  }
  // Applied again after a leave expired: the newer arrangement of that person's period replaces the expired one.
  const periodKey = (a: ActiveSubstitution) => `${a.req.uid}|${a.sub.date}|${a.sub.timetableSlotId}`;
  const arranged = new Set(active.map(periodKey));
  return [...active, ...expired.filter((a) => !arranged.has(periodKey(a)))];
}

async function loadActiveSubstitutions(
  db: Firestore,
  collegeId: string,
  dateISOs: string[],
  opts: { fresh?: boolean; sectionIds?: string[] | null; substituteFacultyId?: string } = {}
): Promise<DateSubstitution[]> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const everyActive = await loadActiveRawCached(db, collegeId, dateISOs, opts.fresh);
  const wanted = opts.sectionIds ? new Set(opts.sectionIds) : null;
  const mineOnly = opts.substituteFacultyId;
  const active = everyActive.filter((a) => (!wanted || wanted.has(a.sub.sectionId)) && (!mineOnly || a.sub.substituteFacultyId === mineOnly));
  if (active.length === 0) return [];

  const sectionIds = Array.from(new Set(active.map((a) => a.sub.sectionId)));
  // Display callers take each section's periods from its stored week (lib/students/sectionWeekStore.ts: 2 reads instead of
  // one per period, checked against the college's timetable version). `fresh` (the write gates) reads the slots themselves.
  const rawSlots: (TimetableSlot & { id: string })[] = [];
  if (opts.fresh) {
    const slotsSnaps = await Promise.all(
      chunk(sectionIds, 30).map((ids) => collegeRef.collection("timetableSlots").where("sectionId", "in", ids).get())
    );
    for (const slotsSnap of slotsSnaps) {
      for (const doc of slotsSnap.docs) rawSlots.push({ id: doc.id, ...doc.data() } as TimetableSlot & { id: string });
    }
  } else {
    const bySection = await loadManySectionSlots(db, collegeId, sectionIds);
    for (const slots of bySection.values()) rawSlots.push(...slots);
  }
  // A section can reuse the same day/period/subject placement across
  // semesters/sessions (e.g. the same subject continuing next semester) - if
  // an earlier semester's/session's now-historical slot doc happened to win
  // this map below, the substitution would resolve to an id nobody currently
  // sees on the grid instead of the live one. Restrict to current slots only,
  // same as every actual timetable read.
  const currentSlots = await filterToCurrentSlots(db, collegeId, rawSlots);
  // Several slots can share one placement (every counsellor of a section; two faculty on one lab), so placement alone
  // can name a colleague's slot: the stored slot is kept while it still sits there, and placement is only the fallback
  // for a slot that was recreated (a counsellor's is told apart by their login).
  const placement = (s: { sectionId?: string; day?: string; periodNumber?: number; subjectId?: string }) => `${s.sectionId}|${s.day}|${s.periodNumber}|${s.subjectId}`;
  const placementById = new Map<string, string>();
  const currentSlotIdByPlacement = new Map<string, string>();
  for (const s of currentSlots) {
    placementById.set(s.id, placement(s));
    currentSlotIdByPlacement.set(placement(s), s.id);
    if (s.counsellorUid) currentSlotIdByPlacement.set(`${placement(s)}|${s.counsellorUid}`, s.id);
  }

  // `dateISOs` now spans several weeks (see currentWeekDateKeys), so the same
  // weekly slot can turn up more than once here - e.g. a leave approved today
  // that crosses from this week into the next still has an entry for each
  // week it touches. Keep only the soonest date per resolved slot (ISO date
  // strings sort chronologically): this week's own date wins whenever one
  // exists, exactly as before extending the window, and a later week's is
  // only surfaced when this week's slot has no substitution recorded at all.
  const bestByResolvedId = new Map<string, { req: { uid: string; employeeName: string }; sub: PeriodSubstitution; resolvedId: string }>();
  for (const { req, sub } of active) {
    const key = placement(sub);
    const resolvedId = placementById.get(sub.timetableSlotId) === key ? sub.timetableSlotId
      : currentSlotIdByPlacement.get(`${key}|${req.uid}`) ?? currentSlotIdByPlacement.get(key) ?? sub.timetableSlotId;
    const existing = bestByResolvedId.get(resolvedId);
    if (!existing || sub.date < existing.sub.date) {
      bestByResolvedId.set(resolvedId, { req, sub, resolvedId });
    }
  }

  return Array.from(bestByResolvedId.values()).map(({ req: r, sub: p, resolvedId }) => ({
    date: p.date, timetableSlotId: resolvedId, day: p.day, periodNumber: p.periodNumber,
    sectionName: p.sectionName, subjectName: p.subjectName,
    substituteFacultyId: p.substituteFacultyId, substituteFacultyName: p.substituteFacultyName,
    requesterUid: r.uid, requesterName: r.employeeName,
  }));
}

// Every timetableSlotId `substituteFacultyId` is covering on `dateISO`,
// mapped to who they're covering FOR (display purposes only) - built on
// getActiveSubstitutionsForDates above (reuse, not re-derived from
// leaveRequests/staffAdjustments directly). Consumed by
// lib/timetable/currentPeriod.ts's getFacultyPeriodsForDate/
// getCurrentTimetableSlot/checkFacultyPeriodWindow so a substitute's own
// attendance flow (today-periods list, and the actual write gate) recognizes
// a slot that was never assigned to them - the substitution is a read-time
// overlay only (see TimetableSlot.substituteFacultyId's own doc-comment,
// never written onto the slot doc itself), so anything that used to resolve
// "my periods" purely off TimetableSlot.facultyId has to check this too.
export async function resolveSubstituteSlotsForDate(
  db: Firestore,
  collegeId: string,
  substituteFacultyId: string,
  dateISO: string,
  opts: { fresh?: boolean } = {},
): Promise<Map<string, { originalFacultyId: string; originalFacultyName: string }>> {
  const subs = await getActiveSubstitutionsForDates(db, collegeId, [dateISO], { ...opts, substituteFacultyId });
  const map = new Map<string, { originalFacultyId: string; originalFacultyName: string }>();
  for (const s of subs) {
    if (s.substituteFacultyId !== substituteFacultyId) continue;
    map.set(s.timetableSlotId, { originalFacultyId: s.requesterUid, originalFacultyName: s.requesterName });
  }
  return map;
}

// Notifies each assigned substitute once - called only when a leave request
// reaches a final APPROVED status (see applications/[id]/route.ts and
// decideFinalStage.ts), never on a tentative HOD forward that might still be
// rejected by the Principal.
export async function notifySubstitutes(db: Firestore, collegeId: string, req: LeaveRequest): Promise<void> {
  if (!req.periodSubstitutions?.length) return;

  const byFaculty = new Map<string, PeriodSubstitution[]>();
  for (const p of req.periodSubstitutions) {
    const arr = byFaculty.get(p.substituteFacultyId) ?? [];
    arr.push(p);
    byFaculty.set(p.substituteFacultyId, arr);
  }

  for (const [facultyId, periods] of byFaculty) {
    const uid = await resolveLoginUidForFacultyMember(db, collegeId, facultyId);
    if (!uid || uid === facultyId) continue; // not provisioned with a login yet - nothing to notify
    const shown = periods.slice(0, 3).map((p) => `${p.subjectName} (${p.day} P${p.periodNumber}, ${dmy(p.date)})`).join("; ");
    const rest = periods.length > 3 ? ` and ${periods.length - 3} more` : "";
    await notify(
      db, collegeId, uid, "SUBSTITUTE_ASSIGNED", "You're covering a class",
      `${req.employeeName} is on approved leave and you've been assigned to cover: ${shown}${rest}.`,
      "/panel/teaching"
    );
  }

  // A period they handed to the person on leave (Work Adjustments): tell the giver who now takes it.
  const byGiver = new Map<string, PeriodSubstitution[]>();
  for (const p of req.periodSubstitutions) {
    if (!p.takenFrom?.facultyId) continue;
    byGiver.set(p.takenFrom.facultyId, [...(byGiver.get(p.takenFrom.facultyId) ?? []), p]);
  }
  for (const [facultyId, periods] of byGiver) {
    const uid = await resolveLoginUidForFacultyMember(db, collegeId, facultyId);
    if (!uid || uid === facultyId || uid === req.uid) continue;
    const shown = periods.slice(0, 3).map((p) => `P${p.periodNumber}${p.sectionName ? ` ${p.sectionName}` : ""} on ${dmy(p.date)} - ${p.substituteFacultyName}`).join("; ");
    const rest = periods.length > 3 ? ` and ${periods.length - 3} more` : "";
    await notify(
      db, collegeId, uid, "SUBSTITUTE_ASSIGNED", "Class you handed over is covered",
      `${req.employeeName} is on approved leave. The class you handed over to them is covered by: ${shown}${rest}.`,
      "/leave/adjustments"
    );
  }
}

/** Notifies period substitutes when an already-approved leave is revoked or cancelled so they know cover is no longer required. */
export async function notifySubstitutesLeaveRevoked(
  db: Firestore,
  collegeId: string,
  req: LeaveRequest,
  verb: "revoked" | "cancelled",
): Promise<void> {
  if (!req.periodSubstitutions?.length) return;

  const byFaculty = new Map<string, PeriodSubstitution[]>();
  for (const p of req.periodSubstitutions) {
    const arr = byFaculty.get(p.substituteFacultyId) ?? [];
    arr.push(p);
    byFaculty.set(p.substituteFacultyId, arr);
  }

  for (const [facultyId, periods] of byFaculty) {
    const uid = await resolveLoginUidForFacultyMember(db, collegeId, facultyId);
    if (!uid || uid === facultyId) continue;
    const shown = periods.slice(0, 3).map((p) => `${p.subjectName} (${p.day} P${p.periodNumber}, ${dmy(p.date)})`).join("; ");
    const rest = periods.length > 3 ? ` and ${periods.length - 3} more` : "";
    await notify(
      db, collegeId, uid, "LEAVE_REVOKED",
      verb === "revoked" ? "Substitute Cover Cancelled (Leave Revoked)" : "Substitute Cover Cancelled",
      `${req.employeeName}'s leave was ${verb}. You no longer need to cover: ${shown}${rest}.`,
      "/panel/teaching"
    );
  }
}
