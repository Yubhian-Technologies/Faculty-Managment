import { isAttendedMark, isOnDutyMark } from "@/lib/studentAttendance/counting";
import type { DayOfWeek, MidTimetable } from "@/types";
import type { StudentResultsView } from "@/lib/examResults/studentResults";

// Pure calculations for the Student Dashboard (components/student/StudentDashboardHome.tsx).
// Server and client call into here so every KPI, schedule indicator, shortage count,
// and attendance trend point is deterministic and unit-tested without Firestore or DOM.

export const STUDENT_SHORTAGE_THRESHOLD = 75;
export const STUDENT_CRITICAL_THRESHOLD = 65;

export interface StudentDailyCount {
  date: string;
  held: number;
  attended: number;
}

export interface StudentTodayPeriod {
  id: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  code: string;
  subjectName: string;
  faculty: string;
  isSubstitute: boolean;
  room: string;
  labBatch: string;
}

export type StudentPeriodState = "NOW" | "NEXT" | "DONE" | "UPCOMING";

export interface StudentScheduleSummary {
  current: StudentTodayPeriod | null;
  next: StudentTodayPeriod | null;
  completedCount: number;
  upcomingCount: number;
  totalCount: number;
  stateById: Record<string, StudentPeriodState>;
}

export interface StudentSubjectAttendanceRow {
  subjectId: string;
  code: string;
  held: number;
  attended: number;
  percent: number | null;
}

export interface StudentAttendanceSummary {
  overallPct: number | null;
  held: number;
  attended: number;
  below75Count: number;
  below65Count: number;
  /** Subjects sorted lowest attendance first, matching HOD's ascending bar order. */
  sortedAscending: StudentSubjectAttendanceRow[];
  shortageSubjects: StudentSubjectAttendanceRow[];
}

export interface StudentMidMarkSubject {
  subjectId: string;
  code: string;
  name: string;
  mids: {
    midNumber: number;
    outOf: number;
    total: number | null;
    absent: boolean;
    frozenAt?: string | null;
  }[];
}

export interface StudentLatestMidRow {
  subjectId: string;
  code: string;
  name: string;
  midNumber: number;
  scored: number | null;
  outOf: number;
  absent: boolean;
  pct: number | null;
}

export interface StudentUpcomingExam {
  date: string;
  subject: string;
  subjectCode: string;
  time: string;
  midNumber: number;
}

export type StudentWeekCellStatus = "PRESENT" | "ABSENT" | "ON_DUTY" | "NOW" | "NOT_POSTED" | "UPCOMING";

export interface StudentWeekCell {
  day: DayOfWeek;
  date: string;
  periodNumber: number;
  code: string;
  subjectName: string;
  faculty: string;
  startTime: string;
  endTime: string;
  room: string;
  labBatch: string;
  isSubstitute: boolean;
  /** The topic the faculty posted when submitting this period's attendance; absent / empty until it is posted. */
  classNotes?: string;
  /** "Unit 2, Unit 3" - the unit(s) posted with the topic; absent / empty on a period marked before units were asked. */
  unitsCovered?: string;
  status: StudentWeekCellStatus;
}

export interface StudentWeekDayRow {
  day: DayOfWeek;
  label: string;
  date: string;
  holidayReason: string | null;
}

export interface StudentWeekGridData {
  weekLabel: string;
  periods: number[];
  days: StudentWeekDayRow[];
  cells: Record<string, StudentWeekCell>;
}

const WEEK_DAYS: { day: DayOfWeek; label: string }[] = [
  { day: "MON", label: "Mon" },
  { day: "TUE", label: "Tue" },
  { day: "WED", label: "Wed" },
  { day: "THU", label: "Thu" },
  { day: "FRI", label: "Fri" },
  { day: "SAT", label: "Sat" },
];

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtShortDayMonth(iso: string): string {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  return `${d} ${SHORT_MONTHS[m - 1] ?? ""}`;
}

/**
 * Returns Mon..Sat calendar dates for the week of `todayIso` (on Sunday, returns the just-ended Mon..Sat week).
 */
export function weekDatesFor(todayIso: string): {
  days: { day: DayOfWeek; label: string; date: string }[];
  weekLabel: string;
} {
  const [y, m, d] = todayIso.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dow = utc.getUTCDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const monMs = utc.getTime() + offsetToMon * 86_400_000;

  const days = WEEK_DAYS.map((meta, idx) => ({
    day: meta.day,
    label: meta.label,
    date: new Date(monMs + idx * 86_400_000).toISOString().slice(0, 10),
  }));
  const weekLabel = `${fmtShortDayMonth(days[0].date)} – ${fmtShortDayMonth(days[days.length - 1].date)}`;
  return { days, weekLabel };
}

/**
 * Determines cell state from submitted attendance marks for this student, or live/past/upcoming slot status.
 */
export function resolveStudentWeekCellStatus(input: {
  date: string;
  today: string;
  startTime: string;
  endTime: string;
  nowHM: string;
  marks?: (string | null)[];
}): StudentWeekCellStatus {
  const { date, today, startTime, endTime, nowHM, marks } = input;
  if (marks && marks.length > 0) {
    if (marks.some((m) => m === "PRESENT")) return "PRESENT";
    if (marks.some((m) => isOnDutyMark(m))) return "ON_DUTY";
    return "ABSENT";
  }
  if (date < today) return "NOT_POSTED";
  if (date > today) return "UPCOMING";
  if (startTime && endTime && startTime <= nowHM && nowHM < endTime) return "NOW";
  if (endTime && endTime <= nowHM) return "NOT_POSTED";
  return "UPCOMING";
}

/**
 * Computes per-day { date, held, attended } for one student from submitted sessions.
 * Matches counting.ts rules (ON_DUTY counts as held and attended).
 */
export function collectStudentDailyCounts(
  sessions: { date: string; entries: { studentId: string; status: string | null }[] }[],
  studentId: string
): StudentDailyCount[] {
  const byDate = new Map<string, { held: number; attended: number }>();
  for (const s of sessions) {
    let cur = byDate.get(s.date);
    for (const e of s.entries) {
      if (e.studentId !== studentId) continue;
      if (!cur) {
        cur = { held: 0, attended: 0 };
        byDate.set(s.date, cur);
      }
      cur.held += 1;
      if (isAttendedMark(e.status)) cur.attended += 1;
    }
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, v]) => ({ date, held: v.held, attended: v.attended }));
}

/**
 * Last `days` working days of a student's daily attendance percentage, oldest first.
 */
export function dailyStudentTrend(
  days: StudentDailyCount[],
  limit = 14,
  upTo?: string
): { date: string; pct: number }[] {
  return [...days]
    .filter((d) => d.held > 0 && (!upTo || d.date <= upTo))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-limit)
    .map((d) => ({
      date: d.date,
      pct: Math.round((d.attended / d.held) * 1000) / 10,
    }));
}

/**
 * Derives live class state at `nowHHMM` ("HH:MM", IST) for today's periods.
 */
export function computeStudentScheduleState(
  periods: StudentTodayPeriod[],
  nowHHMM: string
): StudentScheduleSummary {
  const sorted = [...periods].sort((a, b) => a.periodNumber - b.periodNumber);
  const isRunning = (p: StudentTodayPeriod) => Boolean(p.startTime && p.endTime && p.startTime <= nowHHMM && nowHHMM < p.endTime);
  const isEnded = (p: StudentTodayPeriod) => Boolean(p.endTime && p.endTime <= nowHHMM);
  const isFuture = (p: StudentTodayPeriod) => !isRunning(p) && !isEnded(p);

  const current = sorted.find(isRunning) ?? null;
  const next = sorted.find((p) => (p.startTime ? p.startTime > nowHHMM : isFuture(p))) ?? null;

  let completedCount = 0;
  let upcomingCount = 0;
  const stateById: Record<string, StudentPeriodState> = {};

  for (const p of sorted) {
    if (current && p.id === current.id) {
      stateById[p.id] = "NOW";
    } else if (next && p.id === next.id) {
      stateById[p.id] = "NEXT";
      upcomingCount += 1;
    } else if (isEnded(p)) {
      stateById[p.id] = "DONE";
      completedCount += 1;
    } else {
      stateById[p.id] = "UPCOMING";
      upcomingCount += 1;
    }
  }

  return {
    current,
    next,
    completedCount,
    upcomingCount,
    totalCount: sorted.length,
    stateById,
  };
}

/**
 * Summarizes subject-wise attendance against 75% (shortage) and 65% (critical) thresholds.
 */
export function summarizeStudentAttendance(
  subjects: StudentSubjectAttendanceRow[],
  total: { held: number; attended: number; percent: number | null }
): StudentAttendanceSummary {
  const withClasses = subjects.filter((s) => s.held > 0);
  const sortedAscending = [...withClasses].sort(
    (a, b) => (a.percent ?? 100) - (b.percent ?? 100) || a.code.localeCompare(b.code)
  );
  const shortageSubjects = sortedAscending.filter((s) => s.percent !== null && s.percent < STUDENT_SHORTAGE_THRESHOLD);
  const below65Count = sortedAscending.filter((s) => s.percent !== null && s.percent < STUDENT_CRITICAL_THRESHOLD).length;

  return {
    overallPct: total.percent,
    held: total.held,
    attended: total.attended,
    below75Count: shortageSubjects.length,
    below65Count,
    sortedAscending,
    shortageSubjects,
  };
}

/**
 * Extracts each subject's latest published mid-term score and overall mid average %.
 */
export function summarizeLatestMidMarks(subjects: StudentMidMarkSubject[]): {
  rows: StudentLatestMidRow[];
  avgPct: number | null;
  highestMidNumber: number | null;
} {
  const rows: StudentLatestMidRow[] = [];
  let highestMidNumber: number | null = null;

  for (const sub of subjects) {
    if (!sub.mids.length) continue;
    const latest = [...sub.mids].sort((a, b) => b.midNumber - a.midNumber)[0];
    if (highestMidNumber === null || latest.midNumber > highestMidNumber) highestMidNumber = latest.midNumber;
    const pct = !latest.absent && latest.total !== null && latest.outOf > 0
      ? Math.round((latest.total / latest.outOf) * 1000) / 10
      : null;
    rows.push({
      subjectId: sub.subjectId,
      code: sub.code || sub.name,
      name: sub.name,
      midNumber: latest.midNumber,
      scored: latest.total,
      outOf: latest.outOf,
      absent: latest.absent,
      pct,
    });
  }

  const scoredRows = rows.filter((r) => r.pct !== null);
  const avgPct = scoredRows.length > 0
    ? Math.round((scoredRows.reduce((sum, r) => sum + r.pct!, 0) / scoredRows.length) * 10) / 10
    : null;

  rows.sort((a, b) => (a.pct ?? -1) - (b.pct ?? -1) || a.code.localeCompare(b.code));
  return { rows, avgPct, highestMidNumber };
}

/**
 * Flattens published Mid timetables into upcoming exam items sorted soonest first.
 */
export function extractUpcomingMidExams(
  timetables: MidTimetable[],
  fromDate: string,
  limit = 6
): StudentUpcomingExam[] {
  const out: StudentUpcomingExam[] = [];
  for (const tt of timetables) {
    const sessMap = new Map(tt.sessions.map((s) => [s.id, s]));
    for (const slot of tt.slots) {
      if (slot.date < fromDate) continue;
      const sess = sessMap.get(slot.sessionId);
      const time = sess ? `${sess.from}–${sess.to}` : "";
      out.push({
        date: slot.date,
        subject: slot.subjectName,
        subjectCode: slot.subjectCode,
        time,
        midNumber: tt.midNumber,
      });
    }
  }
  return out
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.subject.localeCompare(b.subject))
    .slice(0, limit);
}

/**
 * Summarizes the student's latest published semester result + backlog count.
 */
export function summarizeStudentResults(view: StudentResultsView | null | undefined) {
  if (!view || !view.semesters.length) return null;
  const latest = view.semesters[view.semesters.length - 1];
  const passed = latest.subjects.filter((s) => s.isPass).length;
  return {
    latestSemester: latest.semester,
    sgpa: latest.sgpa,
    sgpaWithheld: latest.sgpaWithheld,
    cgpa: view.cgpa,
    cgpaWithheld: view.cgpaWithheld,
    passedCount: passed,
    subjectCount: latest.subjects.length,
    backlogCount: view.backlogs.length,
    creditsEarned: view.creditsEarned,
    semesters: view.semesters.map((s) => ({
      semester: s.semester,
      sgpa: s.sgpa,
      sgpaWithheld: s.sgpaWithheld,
      passed: s.subjects.filter((sub) => sub.isPass).length,
      total: s.subjects.length,
      backlogs: s.backlogs.length,
    })),
  };
}

