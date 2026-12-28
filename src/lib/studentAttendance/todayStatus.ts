import { isAttendedMark } from "./counting";
import { lockTagOf } from "./lockTag";
import type { StudentAttendanceEntry } from "@/types";

// "Today Attendance" (Student > Attendance): one student's day, period by period. Pure. A period counts exactly as in
// counting.ts: only a SUBMITTED session that lists the student is held; Permission (ON_DUTY) counts as attended.

export type TodayPeriodStatus = "PRESENT" | "ABSENT" | "ON_DUTY" | "NOT_MARKED" | "UPCOMING";

/** One student's mark, kept small because a whole section's marks are cached together. */
export type CompactMark = Pick<StudentAttendanceEntry, "status" | "locked" | "lockLabel">;

/** A submitted session, reduced to what the day view shows. */
export interface DaySession {
  periodNumber: number;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  facultyName: string;
  labBatch: string;
  /** An Honors / Minor class: shown, but never part of the day's totals (as in every percentage). */
  programme?: boolean;
  marks: Record<string, CompactMark>;
}

/** A period of the student's own timetable today. */
export interface TimetablePeriod {
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectId: string;
  code: string;
  subjectName: string;
  room: string;
  labBatch: string;
}

export interface TodayAttendanceRow {
  key: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  code: string;
  subjectName: string;
  /** Who took the class - only once it is marked (the timetable's name may be on leave today). */
  faculty: string;
  room: string;
  labBatch: string;
  status: TodayPeriodStatus;
  /** Why the mark is what it is: "Approved Exit", "Unit Permission (<unit>)". */
  note?: string;
  programme?: true;
}

export interface TodayAttendance {
  rows: TodayAttendanceRow[];
  summary: { held: number; attended: number; present: number; absent: number; permission: number; notMarked: number; upcoming: number };
}

export function buildTodayAttendance(i: {
  studentId: string;
  periods: TimetablePeriod[];
  sessions: DaySession[];
  /** "HH:MM", IST. */
  now: string;
  timeOf: (periodNumber: number) => { startTime?: string; endTime?: string } | undefined;
  codeOf: (subjectId: string) => string | undefined;
}): TodayAttendance {
  const mine = i.sessions.filter((s) => s.marks[i.studentId]?.status);
  const rows: TodayAttendanceRow[] = [];
  const numbers = [...new Set([...i.periods.map((p) => p.periodNumber), ...mine.map((s) => s.periodNumber)])].sort((a, b) => a - b);

  for (const n of numbers) {
    const planned = i.periods.filter((p) => p.periodNumber === n);
    const held = mine.filter((s) => s.periodNumber === n);
    // What was really taken wins over the timetable: a swapped class carries the other faculty's subject.
    if (held.length > 0) {
      held.forEach((s, k) => {
        const slot = planned.find((p) => p.subjectId === s.subjectId);
        const time = i.timeOf(n);
        const mark = s.marks[i.studentId];
        rows.push({
          key: `${n}_${s.subjectId}_${k}`,
          periodNumber: n,
          startTime: time?.startTime ?? "",
          endTime: time?.endTime ?? "",
          code: slot?.code || i.codeOf(s.subjectId) || s.subjectCode || s.subjectName,
          subjectName: s.subjectName || slot?.subjectName || "",
          faculty: s.facultyName,
          room: slot?.room ?? "",
          labBatch: s.labBatch,
          status: mark.status as TodayPeriodStatus,
          ...(mark.locked ? { note: lockTagOf(mark).text } : {}),
          ...(s.programme ? { programme: true as const } : {}),
        });
      });
      continue;
    }
    planned.forEach((p, k) => rows.push({
      key: `${n}_${p.subjectId}_${k}`,
      periodNumber: n, startTime: p.startTime, endTime: p.endTime,
      code: p.code, subjectName: p.subjectName, faculty: "", room: p.room, labBatch: p.labBatch,
      status: p.startTime && i.now < p.startTime ? "UPCOMING" : "NOT_MARKED",
    }));
  }

  const counted = rows.filter((r) => !r.programme);
  const count = (list: TodayAttendanceRow[], s: TodayPeriodStatus) => list.filter((r) => r.status === s).length;
  const present = count(counted, "PRESENT"), absent = count(counted, "ABSENT"), permission = count(counted, "ON_DUTY");
  return {
    rows,
    summary: {
      held: present + absent + permission,
      attended: counted.filter((r) => isAttendedMark(r.status)).length,
      present, absent, permission,
      notMarked: count(rows, "NOT_MARKED"),
      upcoming: count(rows, "UPCOMING"),
    },
  };
}
