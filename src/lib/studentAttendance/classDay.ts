import { cachedValue } from "@/lib/firestore/sharedReads";
import { suspendedReasonText } from "@/lib/attendance/suspendedDay";
import { loadSuspendedDays } from "@/lib/attendance/suspendedDayServer";
import type { Firestore } from "firebase-admin/firestore";
import type { DayOfWeek } from "@/types";
import { DEFAULT_TIMETABLE_RULES } from "@/types";
import { istDateFromParts, istDateKey } from "@/lib/attendance/istTime";
import { classScopeOf, holidayAppliesToClass, isScopedHoliday, type ClassScope } from "@/lib/college/holidayScope";
import { loadMidExamDays, MID_EXAM_REASON, writesMidOn, type MidExamDay } from "@/lib/midTimetable/examDays";

// Whether classes are actually held on a calendar date, so student attendance
// can't be opened on - and the not-posted sweep doesn't chase faculty for - a
// day the college is closed. Sources, all maintained by College Office: the
// college's configured working days (settings/timetableRules), declared
// holidays (any audience: a students-only holiday or suspension closes classes
// too, unlike faculty attendance), the academic-year summer break, the
// students-only winter/summer sem breaks, and compensatory Sundays the
// Principal has switched on (a Sunday that IS a class day, running another
// weekday's timetable). The Exam Cell's published Mid timetables close the course + year writing that day.

const DAY_BY_INDEX: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

export interface ClassDayInputs {
  dateISO: string; // YYYY-MM-DD, an IST calendar date
  workingDays: DayOfWeek[];
  holidays: { dateKey: string; name: string; years?: number[]; departments?: string[] }[];
  summerBreaks: { fromKey: string; toKey: string; label?: string }[];
  /** Enabled compensatory Sundays: the date and the weekday whose timetable it runs. */
  compensatory?: { dateKey: string; followsDay: DayOfWeek }[];
  /** Published Mid exam dates: no class for the course + year writing (lib/midTimetable/examDays.ts). */
  examDays?: MidExamDay[];
  /** The class asked about. A holiday given to some years / branches only closes a matching class; without a
   *  class, only whole-college holidays count (lib/college/holidayScope.ts). */
  who?: ClassScope | null;
  /** Class-work-suspended days (lib/attendance/suspendedDay.ts): no class for anyone. */
  suspended?: { dateKey: string; reason: string }[];
}

/** Reason classes aren't held on `dateISO`, or null when it's a normal teaching day. */
export function noClassReason(input: ClassDayInputs): string | null {
  const [y, m, d] = input.dateISO.split("-").map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const isCompensatory = jsDay === 0 && !!input.compensatory?.some((c) => c.dateKey === input.dateISO);
  if (jsDay === 0 && !isCompensatory) return "Sunday";
  if (!isCompensatory) {
    const day = DAY_BY_INDEX[jsDay - 1];
    if (!input.workingDays.includes(day)) return "Not a working day";
  }
  const holiday = input.holidays.find((h) => h.dateKey === input.dateISO && holidayAppliesToClass(h, input.who));
  if (holiday) return holiday.name ? `Holiday: ${holiday.name}` : "Holiday";
  const stopped = input.suspended?.find((s) => s.dateKey === input.dateISO);
  if (stopped) return suspendedReasonText(stopped.reason);
  if (writesMidOn(input.examDays, input.dateISO, input.who)) return MID_EXAM_REASON;
  const hit = input.summerBreaks.find((b) => input.dateISO >= b.fromKey && input.dateISO <= b.toKey);
  if (hit) return hit.label ?? "Summer break";
  return null;
}

/**
 * The timetable weekday a class date runs: the date's own weekday, or the
 * weekday a compensatory Sunday follows. Null for an ordinary Sunday.
 */
export function timetableDayFor(
  dateISO: string,
  compensatory?: { dateKey: string; followsDay: DayOfWeek }[]
): DayOfWeek | null {
  const [y, m, d] = dateISO.split("-").map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (jsDay !== 0) return DAY_BY_INDEX[jsDay - 1];
  return compensatory?.find((c) => c.dateKey === dateISO)?.followsDay ?? null;
}

/** The college calendar for [fromISO, toISO] - a few small reads, in parallel, however long the range. */
export async function loadClassCalendar(
  db: Firestore,
  collegeId: string,
  fromISO: string,
  toISO: string
): Promise<Omit<ClassDayInputs, "dateISO">> {
  const [fy, fm, fd] = fromISO.split("-").map(Number);
  const [ty, tm, td] = toISO.split("-").map(Number);
  const start = istDateFromParts(fy, fm, fd);
  const endExclusive = new Date(istDateFromParts(ty, tm, td).getTime() + 24 * 60 * 60 * 1000);
  const collegeRef = db.collection("colleges").doc(collegeId);

  const [rulesSnap, holidaySnap, summerSnap, semBreakSnap, compSnap, examDays, suspendedDays] = await Promise.all([
    collegeRef.collection("settings").doc("timetableRules").get(),
    // A holiday's stored instant is either IST midnight or UTC midnight of its
    // date (both fall on that date in IST), so an IST day window catches both.
    collegeRef.collection("holidays").where("date", ">=", start).where("date", "<", endExclusive).get(),
    collegeRef.collection("summerHolidays").where("toDate", ">=", start).get(),
    collegeRef.collection("semBreaks").where("toDate", ">=", start).get(),
    collegeRef.collection("holidays").where("compensatoryDateKey", ">=", fromISO).where("compensatoryDateKey", "<=", toISO).get(),
    loadMidExamDays(db, collegeId),
    // Cached like the Mid exam days: asked for on every class-day check, changed a few times a year.
    cachedValue(`suspendedDays/${collegeId}`, process.env.FIRESTORE_EMULATOR_HOST ? 0 : 60_000, () => loadSuspendedDays(db, collegeId)),
  ]);

  const rules = rulesSnap.exists ? (rulesSnap.data() as { workingDays?: DayOfWeek[] }) : null;
  const workingDays = rules?.workingDays?.length ? rules.workingDays : DEFAULT_TIMETABLE_RULES.workingDays;

  const summerBreaks = [
    ...summerSnap.docs.map((doc) => {
      const data = doc.data() as { fromDate: { toDate(): Date }; toDate: { toDate(): Date } };
      return { fromKey: istDateKey(data.fromDate.toDate()), toKey: istDateKey(data.toDate.toDate()) };
    }),
    ...semBreakSnap.docs.map((doc) => {
      const data = doc.data() as { kind?: string; fromDate: { toDate(): Date }; toDate: { toDate(): Date } };
      return {
        fromKey: istDateKey(data.fromDate.toDate()),
        toKey: istDateKey(data.toDate.toDate()),
        label: data.kind === "WINTER" ? "Winter sem break" : "Summer sem break",
      };
    }),
  ];

  const compensatory = compSnap.docs.flatMap((doc) => {
    const data = doc.data() as { compensatoryEnabled?: boolean; compensatoryDateKey?: string; compensatoryFollowsDay?: DayOfWeek };
    return data.compensatoryEnabled && data.compensatoryDateKey && data.compensatoryFollowsDay
      ? [{ dateKey: data.compensatoryDateKey, followsDay: data.compensatoryFollowsDay }]
      : [];
  });

  return {
    workingDays,
    holidays: holidaySnap.docs.map((doc) => {
      const data = doc.data() as { date: { toDate(): Date }; name?: string; years?: number[]; departments?: string[] };
      return { dateKey: istDateKey(data.date.toDate()), name: data.name ?? "", years: data.years, departments: data.departments };
    }),
    summerBreaks,
    compensatory,
    examDays: examDays.filter((e) => e.dateKey >= fromISO && e.dateKey <= toISO),
    suspended: suspendedDays.filter((s) => s.date >= fromISO && s.date <= toISO).map((s) => ({ dateKey: s.date, reason: s.reason })),
  };
}

/** Loads the college's calendar and evaluates `dateISO` (for the class `who`, when given). */
export async function getNoClassReason(db: Firestore, collegeId: string, dateISO: string, who?: ClassScope | null): Promise<string | null> {
  const calendar = await loadClassCalendar(db, collegeId, dateISO, dateISO);
  return noClassReason({ dateISO, ...calendar, who });
}

// Per server instance, 60 s: callers that loop over every faculty member (dashboards, the completion report) ask
// the same question hundreds of times; the in-flight promise is shared, so concurrent callers read once.
const noClassCache = new Map<string, { at: number; value: Promise<string | null> }>();

/** getNoClassReason, cached 60 s per college + date. A failed read counts as a class day (never hides classes). */
export function getNoClassReasonCached(db: Firestore, collegeId: string, dateISO: string, who?: ClassScope | null): Promise<string | null> {
  const key = `${collegeId}|${dateISO}|${who ? `${who.courseId ?? ""}:${who.year}:${who.departments.join(",")}` : ""}`;
  const hit = noClassCache.get(key);
  // A day that is over keeps its answer longer (Missed Classes asks about a month of past days).
  const pastDay = dateISO < new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  if (hit && Date.now() - hit.at < (pastDay ? 10 * 60_000 : 60_000) && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = getNoClassReason(db, collegeId, dateISO, who).catch(() => null);
  if (noClassCache.size > 500) noClassCache.clear();
  noClassCache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * The timetable weekday classes follow on `dateISO` (a compensatory Sunday runs
 * another weekday's), or null for an ordinary Sunday. One tiny read.
 */
export async function getTimetableDay(db: Firestore, collegeId: string, dateISO: string): Promise<DayOfWeek | null> {
  const [y, m, d] = dateISO.split("-").map(Number);
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 0) return DAY_BY_INDEX[new Date(Date.UTC(y, m - 1, d)).getUTCDay() - 1];
  const snap = await db.collection("colleges").doc(collegeId).collection("holidays")
    .where("compensatoryDateKey", "==", dateISO).get();
  for (const doc of snap.docs) {
    const data = doc.data() as { compensatoryEnabled?: boolean; compensatoryFollowsDay?: DayOfWeek };
    if (data.compensatoryEnabled && data.compensatoryFollowsDay) return data.compensatoryFollowsDay;
  }
  return null;
}

/**
 * The dates in [fromISO, toISO] (inclusive) on which classes are actually held.
 * Loads the college calendar ONCE for the whole range.
 */
export async function getClassDays(db: Firestore, collegeId: string, fromISO: string, toISO: string, who?: ClassScope | null): Promise<string[]> {
  const [fy, fm, fd] = fromISO.split("-").map(Number);
  const [ty, tm, td] = toISO.split("-").map(Number);
  const calendar = await loadClassCalendar(db, collegeId, fromISO, toISO);

  const out: string[] = [];
  for (let t = Date.UTC(fy, fm - 1, fd); t <= Date.UTC(ty, tm - 1, td) && out.length < 400; t += 86_400_000) {
    const dateISO = new Date(t).toISOString().slice(0, 10);
    if (noClassReason({ dateISO, ...calendar, who }) === null) out.push(dateISO);
  }
  return out;
}

// What closes only SOME classes on one date: holidays given to some years / branches (Holiday.years / departments,
// lib/college/holidayScope.ts) and Mid exam days. Cached 60 s per college + date, like getNoClassReasonCached.
// A failed read = none (never hides classes).
type PartClosures = { holidays: { name: string; years?: number[]; departments?: string[] }[]; examDays: MidExamDay[] };
const scopedCache = new Map<string, { at: number; value: Promise<PartClosures> }>();
function partClosuresOn(db: Firestore, collegeId: string, dateISO: string) {
  const key = `${collegeId}|${dateISO}`;
  const hit = scopedCache.get(key);
  // A day that is over keeps its answer longer (Missed Classes asks about a month of past days).
  const pastDay = dateISO < new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  if (hit && Date.now() - hit.at < (pastDay ? 10 * 60_000 : 60_000) && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value: Promise<PartClosures> = loadClassCalendar(db, collegeId, dateISO, dateISO)
    .then((c) => ({ holidays: c.holidays.filter((h) => h.dateKey === dateISO && isScopedHoliday(h)), examDays: c.examDays ?? [] }))
    .catch(() => ({ holidays: [], examDays: [] }));
  if (scopedCache.size > 500) scopedCache.clear();
  scopedCache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Which of `sectionIds` have no classes on `dateISO` though the college does: a holiday given to their year / branch
 * only ("Holiday: <name>"), or their course + year writing a Mid ("Mid Examinations"). Reads the sections only when
 * there is such a closure that day. Whole-college closures are getNoClassReason's job, not this.
 */
export async function sectionsOffOn(db: Firestore, collegeId: string, dateISO: string, sectionIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(sectionIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const closures = await partClosuresOn(db, collegeId, dateISO);
  if (closures.holidays.length === 0 && closures.examDays.length === 0) return out;
  const ref = db.collection("colleges").doc(collegeId).collection("sections");
  const snaps = await db.getAll(...ids.map((id) => ref.doc(id))).catch(() => []);
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const who = classScopeOf(snap.data() as { year?: number; courseId?: string; department?: string; secondaryDepartments?: string[] });
    const h = closures.holidays.find((x) => holidayAppliesToClass(x, who));
    if (h) out.set(snap.id, h.name ? `Holiday: ${h.name}` : "Holiday");
    else if (writesMidOn(closures.examDays, dateISO, who)) out.set(snap.id, MID_EXAM_REASON);
  }
  return out;
}

/** getNoClassReason for one section: whole-college closures, then a holiday given to its year / branch. */
export async function getSectionNoClassReason(db: Firestore, collegeId: string, dateISO: string, sectionId: string): Promise<string | null> {
  const whole = await getNoClassReasonCached(db, collegeId, dateISO);
  if (whole) return whole;
  return (await sectionsOffOn(db, collegeId, dateISO, [sectionId])).get(sectionId) ?? null;
}
