import { compareSubjects } from "@/lib/subjects/subjectOrder";
import type { Firestore } from "firebase-admin/firestore";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { loadDashSlotData, type DashSlotMeta } from "@/lib/dashboard/studentDashSlots";
import { loadDashWeekSubs, slimSubs } from "@/lib/dashboard/studentDashWeekSubs";
import { findOwnStudent, isLiveAcademicYear, slotVisibleToStudent } from "@/lib/students/ownContext";
import { passwordChangeRequired } from "@/lib/students/passwordGate";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { formatStudentClass } from "@/lib/academic/format";
import { loadMidWindows, slotActiveOn, type MidWindows } from "@/lib/timetable/slotScope";
import { dayBefore } from "@/lib/mentoring/semesterWindows";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { getActiveSubstitutionsForDates } from "@/lib/leave/periodCoverage";
import { buildTimetableColumns } from "@/lib/timetable/gridModel";
import { isProgramme, PROGRAMME_ATTENDANCE, programmeAttendanceId } from "@/lib/programmes/rules";
import { studentSlotFilter } from "@/lib/openElectives/slotQueries";
import { loadClassCalendar, noClassReason, timetableDayFor } from "@/lib/studentAttendance/classDay";
import { classScopeOf } from "@/lib/college/holidayScope";
import { istDateKey, istDayOfWeek, istTimeHHMM } from "@/lib/attendance/istTime";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { computeStudentAttendanceHistory, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { bfCol, loadSectionBroughtForward, type BfRecord } from "@/lib/studentAttendance/broughtForward";
import { loadAcademicYearConfig, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { currentSemesterOf, semesterOptionsForStudent, type YearTiming } from "@/lib/studentAttendance/studentReportRange";
import { midMarksSheetsCol } from "@/lib/midMarks/server";
import { batchesCol, loadResultRules, recordsCol } from "@/lib/examResults/store";
import type { PublishedSitting } from "@/lib/examResults/studentSittings";
import { buildStudentResults } from "@/lib/examResults/studentResults";
import { midTimetableRefs } from "@/lib/midTimetable/server";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { daysOverdue, isOverdue } from "@/lib/library/fine";
import { APPROVAL_COLLECTION } from "@/lib/approvals/firestoreStore";
import { PERMISSION_KIND } from "@/lib/studentPermissions/types";
import {
  dailyStudentTrend,
  extractUpcomingMidExams,
  resolveStudentWeekCellStatus,
  summarizeLatestMidMarks,
  summarizeStudentResults,
  weekDatesFor,
  type StudentLatestMidRow,
  type StudentSubjectAttendanceRow,
  type StudentTodayPeriod,
  type StudentUpcomingExam,
  type StudentWeekCell,
  type StudentWeekDayRow,
  type StudentWeekGridData,
} from "./studentDashboard";
import type { Course, CourseYearTiming, DayOfWeek, MidTimetable, Section, StudentRecord, TimetableSlot } from "@/types";
import type { MidMarksSheet } from "@/types/midMarks";
import { loadSectionSlots } from "@/lib/students/sectionWeekStore";
import { afterPeriodsOf } from "@/lib/timetable/afterCollege";

const DAY_BY_INDEX: Record<number, DayOfWeek> = { 1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT" };

const STUDENT_IDENTITY_TTL_MS = 15 * 60_000;
const SECTION_TODAY_TTL_MS = 3 * 60_000;
/** The days of this week that are already over: changed only by an office correction or late marking. */
const WEEK_PAST_TTL_MS = 10 * 60_000;
/**
 * The semester percentages need a scan of the department's submitted sessions while the attendance tally is not
 * switched on (ATTENDANCE_TALLY=on answers them from a few tally documents instead). Percentages move slowly, so the
 * dashboard shares that scan between students for 10 minutes (other pages keep the 3-minute STUDENT_SELF_VIEW_CACHE_MS).
 */
const DASH_DEPARTMENT_TALLY_TTL_MS = 10 * 60_000;
const STUDENT_SLOW_TTL_MS = 15 * 60_000;
const STUDENT_RESULTS_TTL_MS = 30 * 60_000;
const SHARED_STATIC_TTL_MS = 15 * 60_000;
const DEPTS_TTL_MS = 30 * 60_000;
const PERMS_POOL_TTL_MS = 5 * 60_000;
const BF_EXIST_TTL_MS = 30 * 60_000;

export type DashboardSkipFlag = "midMarks" | "results" | "fees" | "library" | "permissions" | "midTimetable";

export interface StudentDashboardPayload {
  student: {
    name: string;
    rollNumber: string;
    detained?: { until: string | null; inSection: boolean };
  } | null;
  message?: string;
  date: string;
  now: string;
  day: DayOfWeek | null;
  hasSection: boolean;
  hasTiming: boolean;
  className: string;
  isClassRepresentative: boolean;
  periods: StudentTodayPeriod[];
  weeklyAttendance: StudentWeekGridData | null;
  attendance: {
    scopeLabel: string;
    subjects: StudentSubjectAttendanceRow[];
    total: { held: number; attended: number; percent: number | null };
    trend: { date: string; pct: number }[];
    currentSemester: { number: number; from: string; to: string } | null;
  };
  midMarks?: {
    rows: StudentLatestMidRow[];
    avgPct: number | null;
    highestMidNumber: number | null;
  };
  results?: {
    summary: ReturnType<typeof summarizeStudentResults>;
  };
  fees?: {
    hasAccounts: boolean;
    totalBalance: number;
  };
  library?: {
    activeCount: number;
    overdueCount: number;
    overdueFine: number;
  };
  permissions?: {
    pendingCount: number;
  };
  upcomingExams?: StudentUpcomingExam[];
}

export type StudentDashboardLoadResult =
  | { kind: "password_required" }
  | { kind: "ok"; data: StudentDashboardPayload };

function toDateStr(v: unknown): string {
  const d = (v as { toDate?: () => Date })?.toDate ? (v as { toDate: () => Date }).toDate() : new Date(v as string);
  return d.toISOString().slice(0, 10);
}

function toJsDate(v: unknown): Date {
  const t = v as { toDate?: () => Date };
  return typeof t?.toDate === "function" ? t.toDate() : new Date(v as string);
}

async function loadPendingPermissionsPool(db: Firestore, collegeId: string): Promise<Map<string, number>> {
  return cachedValue(`col-pending-perms/${collegeId}`, PERMS_POOL_TTL_MS, async () => {
    const counts = new Map<string, number>();
    const snap = await db
      .collection("colleges")
      .doc(collegeId)
      .collection(APPROVAL_COLLECTION)
      .where("kind", "==", PERMISSION_KIND)
      .where("status", "==", "PENDING")
      .select("requesterUid", "payload.studentUids")
      .get();

    for (const d of snap.docs) {
      const data = d.data() as { requesterUid?: string; payload?: { studentUids?: string[] } };
      const uids = new Set<string>();
      if (data.requesterUid) uids.add(data.requesterUid);
      for (const u of data.payload?.studentUids ?? []) if (u) uids.add(u);
      for (const u of uids) counts.set(u, (counts.get(u) ?? 0) + 1);
    }
    return counts;
  });
}

async function loadPublishedBatchIds(db: Firestore, collegeId: string): Promise<Set<string>> {
  return cachedValue(`col-pub-batches/${collegeId}`, SHARED_STATIC_TTL_MS, async () => {
    const snap = await batchesCol(db, collegeId).where("status", "==", "PUBLISHED").select().get();
    return new Set(snap.docs.map((d) => d.id));
  });
}

async function collegeHasBroughtForward(db: Firestore, collegeId: string): Promise<boolean> {
  return cachedValue(`col-has-bf/${collegeId}`, BF_EXIST_TTL_MS, async () => {
    const snap = await bfCol(db, collegeId).limit(1).select().get();
    return !snap.empty;
  });
}

async function loadStudentDashboardSittings(db: Firestore, collegeId: string, studentId: string): Promise<PublishedSitting[]> {
  const publishedIds = await loadPublishedBatchIds(db, collegeId);
  if (publishedIds.size === 0) return [];
  const snap = await recordsCol(db, collegeId)
    .where("studentId", "==", studentId)
    .where("status", "==", "PUBLISHED")
    .select("semester", "year", "academicYear", "examHeld", "examType", "batchId", "revaluationOf", "revaluesBatchId", "regulation", "subjects", "createdAt")
    .get();
  return snap.docs
    .map((d) => d.data() as {
      semester: number;
      year: number;
      academicYear: string;
      examHeld?: string;
      examType: PublishedSitting["examType"];
      batchId: string;
      revaluationOf?: PublishedSitting["revaluationOf"];
      revaluesBatchId?: string;
      regulation?: string;
      subjects?: PublishedSitting["subjects"];
      createdAt?: { toMillis?: () => number };
    })
    .filter((r) => publishedIds.has(r.batchId))
    .map((r) => ({
      semester: r.semester,
      year: r.year,
      academicYear: r.academicYear,
      examHeld: r.examHeld,
      examType: r.examType,
      batchId: r.batchId,
      ...(r.revaluationOf ? { revaluationOf: r.revaluationOf } : {}),
      ...(r.revaluesBatchId ? { revaluesBatchId: r.revaluesBatchId } : {}),
      regulation: r.regulation ?? "",
      at: r.createdAt?.toMillis?.() ?? 0,
      subjects: r.subjects ?? [],
    }));
}
// Verified students are cached 5m so repeat opens cost 0 reads; anyone who still must change
const verifiedStudents = new Map<string, { at: number; student: StudentRecord & { id: string } }>();

async function loadVerifiedStudent(db: Firestore, collegeId: string, uid: string) {
  const key = `${collegeId}|${uid}`;
  const hit = verifiedStudents.get(key);
  if (hit && Date.now() - hit.at < STUDENT_IDENTITY_TTL_MS) return hit.student;

  const found = await findOwnStudent(db, collegeId, uid);
  if (!found.ok) return null;
  if (!passwordChangeRequired(found.student)) {
    if (verifiedStudents.size >= 500) verifiedStudents.clear();
    verifiedStudents.set(key, { at: Date.now(), student: found.student });
  }
  return found.student;
}

async function loadCachedSectionContext(db: Firestore, collegeId: string, student: StudentRecord & { id: string }) {
  const secKey = `stu-sec/${collegeId}/${student.department}|${student.secondaryDepartment ?? ""}|${student.year}|${student.section ?? ""}`;
  const [sectionDoc, academicYear] = await Promise.all([
    cachedValue(secKey, SHARED_STATIC_TTL_MS, async () => {
      const doc = await findCurrentSectionDoc(db, collegeId, student);
      return doc ? ({ ...(doc.data() as Section), id: doc.id }) : null;
    }),
    cachedValue(`stu-ay/${collegeId}`, SHARED_STATIC_TTL_MS, () => resolveCollegeAcademicYear(db, collegeId)),
  ]);

  if (!sectionDoc) {
    return {
      section: null as (Section & { id: string }) | null,
      course: null as (Course & { id: string }) | null,
      timing: null as CourseYearTiming | null,
      currentSemester: null as number | null,
      academicYear,
    };
  }

  const [course, timing] = await Promise.all([
    cachedValue(`stu-course/${collegeId}/${sectionDoc.courseId}`, SHARED_STATIC_TTL_MS, async () => {
      const snap = await db.collection("colleges").doc(collegeId).collection("courses").doc(sectionDoc.courseId).get();
      return snap.exists ? ({ ...(snap.data() as Course), id: snap.id }) : null;
    }),
    cachedValue(`stu-timing/${collegeId}/${sectionDoc.courseId}/${sectionDoc.year}`, SHARED_STATIC_TTL_MS, () =>
      loadEffectiveTiming(db, collegeId, sectionDoc.courseId, sectionDoc.year)
    ),
  ]);

  return {
    section: sectionDoc,
    course,
    timing,
    currentSemester: resolveCurrentSemester(timing),
    academicYear,
  };
}

type SectionSlotMeta = DashSlotMeta;

type WeekAttEntry = {
  status: string | null;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  facultyName: string;
  /** The topic / Record of the Class Work the faculty entered when submitting the period. */
  classNotes: string;
  /** "Unit 2, Unit 3" - the unit(s) ticked for the period; empty on a period marked before units were asked. */
  unitsCovered?: string;
};

/** The topic a student may see: what the teacher wrote, not the filler the system saves when no topic is needed. */
const studentVisibleTopic = (notes: string | undefined): string => {
  const t = (notes ?? "").trim();
  return t.startsWith("Attendance only - substitute") ? "" : t;
};

/** "Unit 2, Unit 3" from a session's saved units ("" when it has none, as on every period marked before units were asked). */
const unitsText = (units: unknown): string =>
  Array.isArray(units) ? units.map((u) => Number((u as { no?: unknown })?.no)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b).map((n) => `Unit ${n}`).join(", ") : "";

interface SectionWeekBase {
  periods: number[];
  slots: SectionSlotMeta[];
  midWindows: Map<string, MidWindows>;
  shortCodeMap: Record<string, string>;
  subsByDateSlot: Map<string, { substituteFacultyName?: string }>;
  weekAttendance: Map<string, Map<string, WeekAttEntry[]>>;
  days: StudentWeekDayRow[];
  weekLabel: string;
}

async function loadSectionWeekBase(
  db: Firestore,
  collegeId: string,
  section: Section & { id: string },
  timing: CourseYearTiming,
  academicYear: string,
  currentSemester: number | null,
  today: string
): Promise<SectionWeekBase> {
  const { days: rawWeekDays, weekLabel } = weekDatesFor(today);
  const monDate = rawWeekDays[0].date;
  const satDate = rawWeekDays[rawWeekDays.length - 1].date;
  const weekDateList = rawWeekDays.map((d) => d.date);
  const collegeRef = db.collection("colleges").doc(collegeId);

  // Shared by every server instance (lib/dashboard/studentDashSlots.ts); never older than 15 minutes, as before.
  const staticSlotData = await loadDashSlotData(
    collegeId,
    section.id,
    academicYear,
    currentSemester ?? null,
    async () => {
      const filtered = (await loadSectionSlots(db, collegeId, section.id))
        .filter((s) => isLiveAcademicYear(s, academicYear) && matchesCurrentSemester(s.semester, currentSemester));

      const periodCols = buildTimetableColumns(timing, { show: afterPeriodsOf(timing).map((a) => a.period) }).flatMap((c) => (c.kind === "period" ? [[c.periodNumber, c] as const] : []));
      const timeByPeriod = new Map(periodCols);
      const periods = periodCols.map(([p]) => p).sort((a, b) => a - b);

      const subjectIds = Array.from(new Set(filtered.map((s) => s.subjectId).filter(Boolean)));
      const [labModes, shortCodeMap] = await Promise.all([
        filtered.length ? loadLabBatchModes(db, collegeId, filtered.map((s) => ({ sectionId: section.id, subjectId: s.subjectId }))) : Promise.resolve(new Map()),
        subjectIds.length
          ? cachedValue(`stu-sub-codes/${collegeId}/${[...subjectIds].sort().join(",")}`, SHARED_STATIC_TTL_MS, async () => {
              const refs = subjectIds.map((id) => collegeRef.collection("subjects").doc(id));
              const snaps = await db.getAll(...refs);
              return Object.fromEntries(
                snaps.map((s) => {
                  const d = s.data() as { shortCode?: string; code?: string } | undefined;
                  return [s.id, d?.shortCode || d?.code || ""];
                })
              );
            })
          : Promise.resolve({} as Record<string, string>),
      ]);

      const midWindows = new Map<string, MidWindows>();
      for (const s of filtered) {
        if (s.midScope == null) continue;
        const wk = `${s.courseId}|${s.year}|${s.semester ?? ""}`;
        if (!midWindows.has(wk)) {
          midWindows.set(wk, await loadMidWindows(db, collegeId, { courseId: s.courseId, year: s.year, semester: s.semester }));
        }
      }

      const slots: SectionSlotMeta[] = filtered.map((s) => {
        const col = timeByPeriod.get(s.periodNumber);
        const prog = s as TimetableSlot & { programme?: string; electiveGroupId?: string; electiveBatch?: string };
        return {
          id: s.id,
          day: s.day,
          periodNumber: s.periodNumber,
          startTime: col?.startTime ?? "",
          endTime: col?.endTime ?? "",
          code: shortCodeMap[s.subjectId] || s.subjectName,
          subjectId: s.subjectId,
          subjectName: s.subjectName,
          facultyId: s.facultyId,
          facultyName: s.facultyName ?? "",
          room: s.classroom ?? "",
          labBatch: effectiveLabBatch(s.labBatch, labModes, section.id, s.subjectId, s.facultyId, s.batchPinned, s) ?? "",
          midScope: s.midScope,
          semester: s.semester,
          ...(isProgramme(prog) ? { programme: prog.programme, electiveGroupId: prog.electiveGroupId, electiveBatch: prog.electiveBatch } : {}),
        };
      });

      return { periods, slots, midWindows, shortCodeMap };
    }
  );

  const [calendar, subs, weekAtt] = await Promise.all([
    cachedValue(`col-week-cal/${collegeId}/${monDate}`, SHARED_STATIC_TTL_MS, () => loadClassCalendar(db, collegeId, monDate, satDate)),
    // Shared by every server instance (lib/dashboard/studentDashWeekSubs.ts); never older than 3 minutes, as before.
    loadDashWeekSubs(collegeId, section.id, monDate, async () =>
      slimSubs(await getActiveSubstitutionsForDates(db, collegeId, weekDateList, { sectionIds: [section.id] }))
    ),
    // The week's submitted sessions are read in two parts: the days already over (they only change through an
    // office correction / late marking, so they are kept 10 minutes) and today's (kept 3 minutes). A refresh then
    // re-reads one day of sessions instead of the whole week's.
    (async () => {
      const pastTo = today > monDate ? (today > satDate ? satDate : dayBefore(today)) : null;
      const [past, current] = await Promise.all([
        pastTo
          ? cachedValue(`sec-week-att-past/${collegeId}/${section.id}/${monDate}/${pastTo}`, WEEK_PAST_TTL_MS, () => readSectionWeekAttendance(monDate, pastTo))
          : Promise.resolve(null),
        today >= monDate && today <= satDate
          ? cachedValue(`sec-week-att/${collegeId}/${section.id}/${today}`, SECTION_TODAY_TTL_MS, () => readSectionWeekAttendance(today, today))
          : Promise.resolve(null),
      ]);
      const merged = new Map<string, Map<string, WeekAttEntry[]>>();
      for (const part of [past, current]) {
        if (!part) continue;
        for (const [studentId, byPeriod] of part) {
          const into = merged.get(studentId) ?? new Map<string, WeekAttEntry[]>();
          for (const [k, v] of byPeriod) into.set(k, v);
          merged.set(studentId, into);
        }
      }
      return merged;
    })(),
  ]);

  async function readSectionWeekAttendance(fromDate: string, toDate: string): Promise<Map<string, Map<string, WeekAttEntry[]>>> {
    {
      const snap = await collegeRef
        .collection("studentAttendance")
        .where("status", "==", "SUBMITTED")
        .where("sectionId", "==", section.id)
        .where("date", ">=", fromDate)
        .where("date", "<=", toDate)
        .select("date", "periodNumber", "subjectId", "subjectName", "subjectCode", "facultyName", "classNotes", "unitsCovered", "entries")
        .get();

      const byStudent = new Map<string, Map<string, WeekAttEntry[]>>();
      for (const d of snap.docs) {
        const s = d.data() as {
          date: string;
          periodNumber?: number;
          subjectId: string;
          subjectName?: string;
          subjectCode?: string;
          facultyName?: string;
          classNotes?: string;
          unitsCovered?: { no: number }[];
          entries?: { studentId: string; status: string | null }[];
        };
        if (!s.periodNumber || !s.entries?.length) continue;
        const dpKey = `${s.date}|${s.periodNumber}`;
        const seenInSession = new Set<string>();
        for (const e of s.entries) {
          if (!e.studentId || seenInSession.has(e.studentId)) continue;
          seenInSession.add(e.studentId);
          let stMap = byStudent.get(e.studentId);
          if (!stMap) {
            stMap = new Map();
            byStudent.set(e.studentId, stMap);
          }
          const arr = stMap.get(dpKey) ?? [];
          arr.push({
            status: e.status,
            subjectId: s.subjectId,
            subjectName: s.subjectName ?? "",
            subjectCode: s.subjectCode ?? "",
            facultyName: s.facultyName ?? "",
            classNotes: studentVisibleTopic(s.classNotes),
            unitsCovered: unitsText(s.unitsCovered),
          });
          stMap.set(dpKey, arr);
        }
      }
      return byStudent;
    }
  }

  const subsByDateSlot = new Map<string, { substituteFacultyName?: string }>();
  for (const sub of subs) subsByDateSlot.set(`${sub.date}|${sub.timetableSlotId}`, sub);

  const scope = classScopeOf(section);
  const days: StudentWeekDayRow[] = rawWeekDays.map((d) => ({
    day: timetableDayFor(d.date, calendar.compensatory) ?? d.day,
    label: d.label,
    date: d.date,
    holidayReason: noClassReason({ dateISO: d.date, ...calendar, who: scope }),
  }));

  return {
    periods: staticSlotData.periods,
    slots: staticSlotData.slots,
    midWindows: staticSlotData.midWindows,
    shortCodeMap: staticSlotData.shortCodeMap,
    subsByDateSlot,
    weekAttendance: weekAtt,
    days,
    weekLabel,
  };
}

/**
 * The student's Honors / Minor marks of the week, in the same shape as a regular period's, keyed by date + the period
 * number the student SEES (P6 for the first after-college period). Honors / Minor attendance lives in programmeAttendance,
 * never in studentAttendance, so the weekly grid reads it here, only for the periods this student is enrolled in and only
 * for days already started. A read failure leaves the cells as they were (Not Marked / Scheduled).
 */
async function loadProgrammeWeekMarks(
  db: Firestore, collegeId: string, studentId: string, base: SectionWeekBase, today: string, academicYear: string,
  seesProgramme: ((s: { electiveGroupId?: string; electiveBatch?: string; subjectId?: string }) => boolean) | null,
): Promise<Map<string, WeekAttEntry[]>> {
  const out = new Map<string, WeekAttEntry[]>();
  if (!seesProgramme || !academicYear) return out;
  const wanted: { key: string; ref: FirebaseFirestore.DocumentReference; slot: SectionSlotMeta }[] = [];
  const col = db.collection("colleges").doc(collegeId).collection(PROGRAMME_ATTENDANCE);
  for (const d of base.days) {
    if (d.holidayReason || d.date > today) continue;
    for (const s of base.slots) {
      if (s.day !== d.day || !s.programme || !s.electiveGroupId || s.semester == null || !seesProgramme(s)) continue;
      wanted.push({
        key: `${d.date}|${s.periodNumber}`,
        ref: col.doc(programmeAttendanceId(s.electiveGroupId, academicYear, s.semester, d.date, s.periodNumber, s.electiveBatch)),
        slot: s,
      });
    }
  }
  if (wanted.length === 0) return out;
  try {
    const snaps = await db.getAll(...wanted.map((w) => w.ref));
    snaps.forEach((snap, i) => {
      if (!snap.exists || snap.get("status") !== "SUBMITTED") return;
      const mine = ((snap.get("entries") ?? []) as { studentId?: string; status?: string | null }[]).find((e) => e.studentId === studentId);
      if (!mine) return;
      const w = wanted[i];
      out.set(w.key, [{
        status: mine.status ?? null,
        subjectId: w.slot.subjectId, subjectName: w.slot.subjectName, subjectCode: w.slot.code,
        facultyName: String(snap.get("facultyName") ?? w.slot.facultyName ?? ""), classNotes: studentVisibleTopic(snap.get("classNotes")),
        unitsCovered: unitsText(snap.get("unitsCovered")),
      }]);
    });
  } catch (err) {
    console.error("[student dashboard programme marks]", err);
  }
  return out;
}

function buildStudentPeriodsAndWeekGrid(
  base: SectionWeekBase,
  studentId: string,
  studentLabBatch: string | undefined,
  courseId: string,
  year: number,
  today: string,
  nowHM: string,
  todayDay: DayOfWeek | null,
  // Which Honors / Minor periods this student sees (their own class only); null = no such period in the section.
  seesProgramme: ((s: { electiveGroupId?: string; electiveBatch?: string; subjectId?: string }) => boolean) | null = null,
  programmeMarks: Map<string, WeekAttEntry[]> | null = null,
): { periods: StudentTodayPeriod[]; weeklyAttendance: StudentWeekGridData } {
  const join = (a: string, b: string) => Array.from(new Set([...a.split(", "), ...b.split(", ")].filter(Boolean))).join(", ");
  const regularAtt = base.weekAttendance.get(studentId) ?? new Map<string, WeekAttEntry[]>();
  const stAtt = programmeMarks && programmeMarks.size > 0 ? new Map([...regularAtt, ...programmeMarks]) : regularAtt;
  const cells: Record<string, StudentWeekCell> = {};
  const maxPeriodNumbers = new Set(base.periods);

  const visibleSlotsForDay = (day: DayOfWeek, date: string) =>
    base.slots.filter((s) => {
      if (s.day !== day) return false;
      if (s.programme && !(seesProgramme?.(s) ?? false)) return false;
      if (s.midScope != null) {
        const win = base.midWindows.get(`${courseId}|${year}|${s.semester ?? ""}`);
        if (win && !slotActiveOn({ midScope: s.midScope }, date, win)) return false;
      }
      return slotVisibleToStudent({ labBatch: s.labBatch }, studentLabBatch);
    });

  // Today's detailed period list.
  const todayMerged = new Map<string, StudentTodayPeriod & { subjectId: string }>();
  if (todayDay) {
    for (const s of [...visibleSlotsForDay(todayDay, today)].sort((a, b) => a.periodNumber - b.periodNumber)) {
      const sub = base.subsByDateSlot.get(`${today}|${s.id}`);
      const faculty = sub?.substituteFacultyName || s.facultyName;
      const isSubstitute = Boolean(sub);
      const key = `${s.periodNumber}_${s.subjectId}`;
      const have = todayMerged.get(key);
      if (!have) {
        todayMerged.set(key, {
          id: s.id,
          periodNumber: s.periodNumber,
          startTime: s.startTime,
          endTime: s.endTime,
          code: s.code,
          subjectName: s.subjectName,
          faculty,
          isSubstitute,
          room: s.room,
          labBatch: s.labBatch,
          subjectId: s.subjectId,
        });
      } else {
        have.faculty = join(have.faculty, faculty);
        have.labBatch = join(have.labBatch, s.labBatch);
        have.room = have.room || s.room;
        have.isSubstitute = have.isSubstitute || isSubstitute;
      }
    }
  }
  const periods: StudentTodayPeriod[] = Array.from(todayMerged.values()).map(({ subjectId: _subjectId, ...rest }) => {
    void _subjectId;
    return rest;
  });

  // Weekly Mon..Sat x P1..Pn grid.
  for (const d of base.days) {
    const daySlots = d.holidayReason ? [] : visibleSlotsForDay(d.day, d.date);
    const slotsByPeriod = new Map<number, SectionSlotMeta[]>();
    for (const s of daySlots) {
      maxPeriodNumbers.add(s.periodNumber);
      const arr = slotsByPeriod.get(s.periodNumber) ?? [];
      arr.push(s);
      slotsByPeriod.set(s.periodNumber, arr);
    }

    // Also inspect any submitted session for this student on this date (covers adjusted/extra classes).
    for (const [dpKey, entries] of stAtt) {
      if (!dpKey.startsWith(`${d.date}|`)) continue;
      const pNum = Number(dpKey.split("|")[1]);
      if (pNum) maxPeriodNumbers.add(pNum);
      if (slotsByPeriod.has(pNum) || !pNum) continue;
      const first = entries[0];
      slotsByPeriod.set(pNum, [
        {
          id: `extra-${dpKey}`,
          day: d.day,
          periodNumber: pNum,
          startTime: "",
          endTime: "",
          code: base.shortCodeMap[first.subjectId] || first.subjectCode || first.subjectName,
          subjectId: first.subjectId,
          subjectName: first.subjectName,
          facultyId: "",
          facultyName: entries.map((e) => e.facultyName).filter(Boolean).join(", "),
          room: "",
          labBatch: "",
        },
      ]);
    }

    for (const [pNum, pSlots] of slotsByPeriod) {
      const dpKey = `${d.date}|${pNum}`;
      const posted = stAtt.get(dpKey) ?? [];
      // If multiple lab batches or an adjusted class ran, show the subject actually marked for this student first.
      const matchedSlot = posted.length
        ? pSlots.find((s) => posted.some((x) => x.subjectId === s.subjectId)) ?? pSlots[0]
        : pSlots[0];
      const postedFirst = posted[0];
      // An Honors / Minor period shows its own subject's short code, like any other period.
      const code = (postedFirst ? base.shortCodeMap[postedFirst.subjectId] || postedFirst.subjectCode : "") || matchedSlot.code;
      const subjectName = postedFirst?.subjectName || matchedSlot.subjectName;
      const faculties = pSlots
        .map((s) => base.subsByDateSlot.get(`${d.date}|${s.id}`)?.substituteFacultyName || s.facultyName)
        .filter(Boolean);
      const faculty = posted.length
        ? Array.from(new Set(posted.map((x) => x.facultyName).filter(Boolean))).join(", ") || Array.from(new Set(faculties)).join(", ")
        : Array.from(new Set(faculties)).join(", ");
      const isSubstitute = pSlots.some((s) => Boolean(base.subsByDateSlot.get(`${d.date}|${s.id}`)));

      cells[dpKey] = {
        day: d.day,
        date: d.date,
        periodNumber: pNum,
        code,
        subjectName,
        faculty,
        startTime: matchedSlot.startTime,
        endTime: matchedSlot.endTime,
        room: Array.from(new Set(pSlots.map((s) => s.room).filter(Boolean))).join(", "),
        labBatch: Array.from(new Set(pSlots.map((s) => s.labBatch).filter(Boolean))).join(", "),
        isSubstitute,
        // The topic the faculty posted for this period (the subject marked for this student first; each distinct one once).
        classNotes: Array.from(new Set(
          [...posted.filter((x) => x.subjectId === (postedFirst?.subjectId ?? "")), ...posted].map((x) => x.classNotes).filter(Boolean),
        )).join(" | "),
        unitsCovered: Array.from(new Set(
          [...posted.filter((x) => x.subjectId === (postedFirst?.subjectId ?? "")), ...posted].map((x) => x.unitsCovered ?? "").filter(Boolean),
        )).join(" | "),
        status: resolveStudentWeekCellStatus({
          date: d.date,
          today,
          startTime: matchedSlot.startTime,
          endTime: matchedSlot.endTime,
          nowHM,
          marks: posted.map((x) => x.status),
        }),
      };
    }
  }

  return {
    periods,
    weeklyAttendance: {
      weekLabel: base.weekLabel,
      periods: Array.from(maxPeriodNumbers).sort((a, b) => a - b),
      days: base.days,
      cells,
    },
  };
}

/**
 * Single aggregated loader for the student dashboard home. Pools section-wide
 * timetable slots, department-wide attendance tallies, section-wide frozen mid
 * marks, college-wide published mid timetables & result rules, and uses minimal
 * `.select(...)` projections for fees, library loans, and permissions.
 */
export async function loadStudentDashboard(
  db: Firestore,
  collegeId: string,
  uid: string,
  skip: ReadonlySet<DashboardSkipFlag> = new Set()
): Promise<StudentDashboardLoadResult> {
  const student = await loadVerifiedStudent(db, collegeId, uid);
  const now = new Date();
  const today = istDateKey(now);
  const nowHM = istTimeHHMM(now);
  const day = DAY_BY_INDEX[istDayOfWeek(now)] ?? null;

  if (!student) {
    return {
      kind: "ok",
      data: {
        student: null,
        message: "Your login is not linked to a student record yet. Contact your College Office.",
        date: today,
        now: nowHM,
        day,
        hasSection: false,
        hasTiming: false,
        className: "",
        isClassRepresentative: false,
        periods: [],
        weeklyAttendance: null,
        attendance: {
          scopeLabel: "",
          subjects: [],
          total: { held: 0, attended: 0, percent: null },
          trend: [],
          currentSemester: null,
        },
      },
    };
  }

  if (passwordChangeRequired(student)) {
    return { kind: "password_required" };
  }

  const skipKey = [...skip].sort().join(",");
  const data = await cachedValue(`stu-dash/${collegeId}/${uid}/${today}/${skipKey}`, SECTION_TODAY_TTL_MS, async () => {
    const ctx = await loadCachedSectionContext(db, collegeId, student);
    const { section, course, timing } = ctx;
    const isCr = Boolean(section?.classRepresentatives?.some((r) => r.studentId === student.id));

    // Weekly Mon-Sat attendance matrix + Today's timetable (section-pooled!).
    let periods: StudentTodayPeriod[] = [];
    let weeklyAttendance: StudentWeekGridData | null = null;
    if (section && timing) {
      const weekBase = await loadSectionWeekBase(db, collegeId, section, timing, ctx.academicYear, ctx.currentSemester, today);
      const seesProgramme = weekBase.slots.some((s) => s.programme)
        ? await studentSlotFilter(db, collegeId, student.id, ctx.currentSemester, ctx.academicYear || undefined)
        : null;
      const programmeMarks = await loadProgrammeWeekMarks(db, collegeId, student.id, weekBase, today, ctx.academicYear, seesProgramme);
      const built = buildStudentPeriodsAndWeekGrid(
        weekBase,
        student.id,
        student.labBatch,
        section.courseId,
        Number(section.year),
        today,
        nowHM,
        day,
        seesProgramme,
        programmeMarks,
      );
      periods = built.periods;
      weeklyAttendance = built.weeklyAttendance;
    }

    // Current semester bounds resolved directly from cached `timing` (no 1..year timing fan-out).
    const semTimings: YearTiming[] = timing?.semesters?.length
      ? [
          {
            year: student.year,
            semesters: timing.semesters.map((s) => ({
              semester: s.semester,
              startDate: toDateStr(s.startDate),
              endDate: toDateStr(s.endDate),
            })),
          },
        ]
      : [];
    const semesters = semTimings.length ? semesterOptionsForStudent(semTimings, student.year, today) : [];
    const currentSem = currentSemesterOf(semesters, today);

    let from: string | null = currentSem?.startDate ?? null;
    let to: string | null = currentSem?.endDate ?? null;
    let scopeLabel = currentSem ? `Semester ${currentSem.semester} (till now)` : "Current Academic Year (till now)";
    if (!currentSem) {
      const cfg = await cachedValue(`stu-ay-cfg/${collegeId}`, SHARED_STATIC_TTL_MS, () => loadAcademicYearConfig(db, collegeId));
      const win = windowForAcademicYear(cfg.currentLabel, cfg);
      if (win) {
        from = win.from;
        to = win.to;
        scopeLabel = `${win.label} (till now)`;
      }
    }

    const effectiveTo = to && to > today ? today : to;

    // Attendance & slow per-student summaries in parallel.
    const [attResult, slowSummary, pendingPermsCount, resultsSummary] = await Promise.all([
      (async () => {
        const hasBf = section ? await collegeHasBroughtForward(db, collegeId) : false;
        const sectionBf =
          section && hasBf
            ? await cachedValue(`sec-bf/${collegeId}/${section.id}`, SHARED_STATIC_TTL_MS, () =>
                loadSectionBroughtForward(db, collegeId, section.id)
              )
            : new Map<string, BfRecord[]>();
        const prefetchedBf = section ? (sectionBf.get(student.id) ?? []) : undefined;
        const { subjects, daily } = await computeStudentAttendanceHistory(
          db,
          collegeId,
          student.id,
          () =>
            cachedValue(`stu-depts/${collegeId}/${student.id}`, DEPTS_TTL_MS, () =>
              studentDepartmentsForHistory(db, collegeId, student)
            ),
          { from, to: effectiveTo },
          { cacheMs: DASH_DEPARTMENT_TALLY_TTL_MS, joinedOn: effectiveJoiningDate(student), includeDaily: true, prefetchedBf }
        );
        const rows: StudentSubjectAttendanceRow[] = [...subjects].sort((x, y) => compareSubjects({ name: x.subjectName, code: x.subjectCode }, { name: y.subjectName, code: y.subjectCode }))
          .map((s) => ({
            subjectId: s.subjectId,
            code: s.shortCode || s.subjectCode,
            held: s.held,
            attended: s.attend,
            percent: calcPercent(s.attend, s.held),
          }));
        const held = rows.reduce((n, r) => n + r.held, 0);
        const attended = rows.reduce((n, r) => n + r.attended, 0);
        return {
          scopeLabel,
          subjects: rows,
          total: { held, attended, percent: calcPercent(attended, held) },
          trend: dailyStudentTrend(daily ?? [], 14, today),
          currentSemester: currentSem ? { number: currentSem.semester, from: currentSem.startDate, to: currentSem.endDate } : null,
        };
      })(),
      cachedValue(`stu-dash-slow/${collegeId}/${student.id}/${today}/${skipKey}`, STUDENT_SLOW_TTL_MS, async () => {
        const collegeRef = db.collection("colleges").doc(collegeId);
        const branches = new Set([student.department, student.secondaryDepartment].filter(Boolean) as string[]);

        const [midMarks, fees, library, upcomingExams] = await Promise.all([
          !skip.has("midMarks") && student.courseId && student.section
            ? cachedValue(`sec-frozen-mids/${collegeId}/${student.courseId}/${student.section}`, SHARED_STATIC_TTL_MS, async () =>
                (
                  await midMarksSheetsCol(db, collegeId)
                    .where("courseId", "==", student.courseId!)
                    .where("sectionName", "==", student.section!)
                    .where("status", "==", "FROZEN")
                    .get()
                ).docs.map((d) => d.data() as MidMarksSheet)
              ).then((sheets) => {
                const relevant = sheets.filter(
                  (s) => branches.has(s.department) && (s.year == null || student.year == null || s.year === student.year)
                );
                const bySubject = new Map<
                  string,
                  { subjectId: string; code: string; name: string; mids: { midNumber: number; outOf: number; total: number | null; absent: boolean; frozenAt: string | null }[] }
                >();
                for (const s of relevant) {
                  const e = s.entries.find((x) => x.studentId === student.id);
                  if (!e) continue;
                  const cur = bySubject.get(s.subjectId) ?? {
                    subjectId: s.subjectId,
                    code: s.subjectCode ?? "",
                    name: s.subjectName,
                    mids: [],
                  };
                  cur.mids.push({
                    midNumber: s.midNumber,
                    outOf: s.sheet.paperMax,
                    total: e.absent ? null : e.total,
                    absent: !!e.absent,
                    frozenAt: s.frozenAt ?? null,
                  });
                  bySubject.set(s.subjectId, cur);
                }
                return summarizeLatestMidMarks([...bySubject.values()]);
              })
            : undefined,

          !skip.has("fees")
            ? collegeRef
                .collection("feeAccounts")
                .where("studentId", "==", student.id)
                .select("balance")
                .get()
                .then((snap) => ({
                  hasAccounts: !snap.empty,
                  totalBalance: snap.docs.reduce((sum, d) => sum + Math.max(0, Number(d.get("balance") ?? 0)), 0),
                }))
            : undefined,

          !skip.has("library")
            ? collegeRef
                .collection("bookLoans")
                .where("studentId", "==", student.id)
                .where("status", "in", ["ACTIVE", "OVERDUE"])
                .select("dueAt")
                .get()
                .then(async (snap) => {
                  const loans = snap.docs.map((d) => toJsDate(d.get("dueAt")));
                  const overdueDates = loans.filter((dueAt) => isOverdue(dueAt, now));
                  if (overdueDates.length === 0) {
                    return { activeCount: loans.length, overdueCount: 0, overdueFine: 0 };
                  }
                  const settings = await cachedValue(`col-settings/${collegeId}`, SHARED_STATIC_TTL_MS, () =>
                    loadCollegeSettings(db, collegeId)
                  );
                  const finePerDay = settings.libraryFinePerDay ?? 1;
                  const overdueFine = overdueDates.reduce((sum, dueAt) => sum + daysOverdue(dueAt, now) * finePerDay, 0);
                  return { activeCount: loans.length, overdueCount: overdueDates.length, overdueFine };
                })
            : undefined,

          !skip.has("midTimetable") && section
            ? cachedValue(`mid-tt-published-all/${collegeId}`, SHARED_STATIC_TTL_MS, async () =>
                (await midTimetableRefs(db, collegeId).timetables.where("status", "==", "PUBLISHED").get()).docs.map((d) => ({
                  id: d.id,
                  ...(d.data() as Omit<MidTimetable, "id">),
                }))
              ).then((all) => {
                const mine = all.filter(
                  (t) => t.courseIds.includes(section.courseId) && t.year === Number(section.year) && t.branch === section.department
                );
                return extractUpcomingMidExams(mine, today, 6);
              })
            : !skip.has("midTimetable")
              ? []
              : undefined,
        ]);

        return { midMarks, fees, library, upcomingExams };
      }),
      !skip.has("permissions")
        ? loadPendingPermissionsPool(db, collegeId).then((m) => ({ pendingCount: m.get(uid) ?? 0 }))
        : Promise.resolve(undefined),
      !skip.has("results")
        ? cachedValue(`stu-dash-res/${collegeId}/${student.id}`, STUDENT_RESULTS_TTL_MS, async () => {
            const [{ rules }, sittings] = await Promise.all([
              cachedValue(`exam-rules/${collegeId}`, SHARED_STATIC_TTL_MS, () => loadResultRules(db, collegeId)),
              loadStudentDashboardSittings(db, collegeId, student.id),
            ]);
            return { summary: summarizeStudentResults(buildStudentResults(sittings, rules)) };
          })
        : Promise.resolve(undefined),
    ]);

    return {
      student: {
        name: student.name,
        rollNumber: student.rollNumber,
        ...(student.status === "DETAINED" ? { detained: { until: student.detainedUntil ?? null, inSection: !!student.section } } : {}),
      },
      date: today,
      now: nowHM,
      day,
      hasSection: Boolean(section),
      hasTiming: Boolean(timing),
      className: section
        ? formatStudentClass({
            year: section.year,
            courseName: course?.name,
            courseCode: course?.code,
            semester: ctx.currentSemester,
            sectionName: section.name,
          })
        : "",
      isClassRepresentative: isCr,
      periods,
      weeklyAttendance,
      attendance: attResult,
      ...slowSummary,
      ...(resultsSummary ? { results: resultsSummary } : {}),
      ...(pendingPermsCount ? { permissions: pendingPermsCount } : {}),
    };
  });

  // Always return current minute IST `now` on top of cached periods.
  return { kind: "ok", data: { ...data, now: nowHM } };
}
