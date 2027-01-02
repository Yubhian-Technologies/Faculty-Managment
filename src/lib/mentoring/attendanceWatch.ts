import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { classLabeller } from "@/lib/students/classLabel";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { computeStudentAttendanceHistory, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { DEFAULT_SHORTAGE_THRESHOLD, isShortage } from "@/lib/studentAttendance/shortage";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { sectionDayMarks } from "@/lib/studentAttendance/todayMarks";
import type { DaySession } from "@/lib/studentAttendance/todayStatus";
import type { StudentRecord } from "@/types";
import type { MenteeSummary } from "@/types/mentoring";
import { loadStudentSemesterRanges } from "./progress";
import { currentMentoringSemester } from "./semesterRanges";
import { toMenteeSummary } from "./summary";

// The counsellor's daily watch over their own counselees (faculty dashboard): who is absent today, and who is below the
// shortage mark this semester. Server only; the caller passes the SIGNED-IN uid, so nobody can ask for another's list.

/** A department's sessions are scanned once and shared for this long (percentages move slowly). */
const PERCENT_CACHE_MS = 10 * 60_000;
const AT_A_TIME = 5;

/** `classLabel`: "II B.Tech. CSE - A". */
export interface WatchedCounselee extends MenteeSummary { classLabel: string }
export interface AbsentCounselee extends WatchedCounselee { absentPeriods: number[]; markedPeriods: number }
export interface LowCounselee extends WatchedCounselee { percent: number; held: number; attended: number }
export interface AttendanceWatch {
  date: string;
  threshold: number;
  counselees: number;
  /** How many counselees have at least one period marked today - tells "nobody absent" from "nothing marked yet". */
  markedToday: number;
  absent: AbsentCounselee[];
  low: LowCounselee[];
}

/** The periods of today a student was marked in, and those they were marked absent in. */
export function todayPeriodsOf(sessions: readonly DaySession[], studentId: string): { marked: number[]; absent: number[] } {
  const marked = new Set<number>(), absent = new Set<number>(), attended = new Set<number>();
  for (const s of sessions) {
    const status = s.marks[studentId]?.status;
    if (!status) continue;
    marked.add(s.periodNumber);
    if (status === "ABSENT") absent.add(s.periodNumber);
    else attended.add(s.periodNumber);
  }
  const sorted = (x: Iterable<number>) => [...x].sort((a, b) => a - b);
  // Two sessions of one period (a split lab): attended in either one is not an absence.
  return { marked: sorted(marked), absent: sorted([...absent].filter((p) => !attended.has(p))) };
}

type Counselee = StudentRecord & { id: string };
const classKey = (s: Counselee) => `${s.department}|${s.secondaryDepartment ?? ""}|${s.section}|${s.year}|${s.courseId ?? ""}`;

export async function loadAttendanceWatch(db: Firestore, collegeId: string, mentorUid: string, now = new Date()): Promise<AttendanceWatch> {
  const date = istDateKey(now);
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("mentorUid", "==", mentorUid).get();
  const students = snap.docs
    .map((d) => ({ ...(d.data() as StudentRecord), id: d.id }))
    .filter((s) => !s.status || s.status === "REGULAR")
    .sort(compareStudentsBySectionThenRoll);

  // One section lookup and one semester lookup per class, however many counselees sit in it.
  const todays = new Map<string, Promise<DaySession[]>>();
  const todayOf = (s: Counselee) => {
    let v = todays.get(classKey(s));
    if (!v) {
      v = findCurrentSectionDoc(db, collegeId, s).then((sec) => (sec ? sectionDayMarks(db, collegeId, sec.id, date) : []));
      todays.set(classKey(s), v);
    }
    return v;
  };
  const semesters = new Map<string, Promise<{ from: string; to: string } | null>>();
  const semesterOf = (s: Counselee) => {
    const key = `${s.courseId ?? ""}|${s.year}`;
    let v = semesters.get(key);
    if (!v) {
      v = loadStudentSemesterRanges(db, collegeId, s).then((ranges) => {
        const cur = currentMentoringSemester(ranges, date);
        return cur?.startDate && cur.endDate ? { from: cur.startDate, to: cur.endDate } : null;
      });
      semesters.set(key, v);
    }
    return v;
  };

  const labelOf = await classLabeller(db, collegeId);
  const watched = (s: Counselee): WatchedCounselee => ({ ...toMenteeSummary(s), classLabel: labelOf(s) });

  const absent: AbsentCounselee[] = [];
  const low: LowCounselee[] = [];
  let markedToday = 0;
  const one = async (s: Counselee) => {
    const [sessions, semester] = await Promise.all([todayOf(s), semesterOf(s)]);
    const today = todayPeriodsOf(sessions, s.id);
    if (today.marked.length) markedToday++;
    if (today.absent.length) absent.push({ ...watched(s), absentPeriods: today.absent, markedPeriods: today.marked.length });
    // No semester dates = no percentage here: an unbounded scan of every year is never run for a dashboard.
    if (!semester) return;
    const { total } = await computeStudentAttendanceHistory(
      db, collegeId, s.id, () => studentDepartmentsForHistory(db, collegeId, s), semester,
      { joinedOn: effectiveJoiningDate(s), cacheMs: PERCENT_CACHE_MS }
    );
    if (isShortage(total.held, total.attend)) low.push({ ...watched(s), percent: calcPercent(total.attend, total.held) ?? 0, held: total.held, attended: total.attend });
  };
  for (let i = 0; i < students.length; i += AT_A_TIME) await Promise.all(students.slice(i, i + AT_A_TIME).map(one));

  // Absent all day first; lowest percentage first. Ties keep the class / Regd. No order.
  const order = new Map(students.map((s, i) => [s.id, i]));
  const byList = (a: MenteeSummary, b: MenteeSummary) => order.get(a.id)! - order.get(b.id)!;
  absent.sort((a, b) => b.absentPeriods.length / b.markedPeriods - a.absentPeriods.length / a.markedPeriods || byList(a, b));
  low.sort((a, b) => a.percent - b.percent || byList(a, b));
  return { date, threshold: DEFAULT_SHORTAGE_THRESHOLD, counselees: students.length, markedToday, absent, low };
}
