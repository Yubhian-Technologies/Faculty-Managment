import { isProgramme, programmeAttendanceId, PROGRAMME_ATTENDANCE } from "@/lib/programmes/rules";
import type { Firestore } from "firebase-admin/firestore";
import { UNAVAILABLE_MESSAGES, type UnavailableReason } from "@/lib/timetable/currentPeriod";

// A faculty member's elective batches for one day, shown on Mark Attendance as one card each. The batch has a normal
// timetable slot in every section its students sit in; here those slots are folded into ONE entry (the batch's students
// are marked as one list). The window is the real one - the same open / closed rule, times and posting extension a normal
// class uses - because it comes straight from the day's resolved periods.

export interface ElectivePeriod {
  groupId: string;
  batch: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  closeTime: string;
  phase: "UPCOMING" | "OPEN" | "ENDED";
  isOpen: boolean;
  /** Why it cannot be marked at all (no timings, semester over ...), else null. */
  blocked: string | null;
  submitted: boolean;
  sections: string[];
}

/** The slice of a resolved day period (lib/attendance/checkInRuleServer DayPeriod) this needs. */
export interface DayPeriodLike {
  slot: { assignmentId: string; periodNumber: number; subjectId?: string; subjectName?: string; displayCode?: string; sectionId?: string; electiveGroupId?: string; electiveBatch?: string };
  startTime: string; endTime: string; closeTime: string;
  unavailableReason?: UnavailableReason; postingClosed?: string; allocated?: boolean;
}

const toMin = (hhmm: string) => (hhmm ? Number(hhmm.split(":")[0]) * 60 + Number(hhmm.split(":")[1]) : Number.MAX_SAFE_INTEGER);

export const isElectiveSlot = (s: { electiveGroupId?: string; electiveBatch?: string }) => !!s.electiveGroupId && !!s.electiveBatch;

/** Session id of one section's part of a batch's period - the normal id, built on that section's assignment. */
export const electiveSessionId = (assignmentId: string, date: string, periodNumber: number) => `${assignmentId}_${date}_${periodNumber}`;

export async function electivePeriodsFrom(
  db: Firestore, collegeId: string, dayPeriods: DayPeriodLike[], date: string, nowMinutes: number,
): Promise<ElectivePeriod[]> {
  const groups = new Map<string, DayPeriodLike[]>();
  for (const p of dayPeriods) {
    if (!isElectiveSlot(p.slot)) continue;
    const key = `${p.slot.electiveGroupId}|${p.slot.electiveBatch}|${p.slot.periodNumber}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const college = db.collection("colleges").doc(collegeId);
  const out: ElectivePeriod[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    // Submitted once every section's normal session for this period is submitted. A Honors / Minor class has one
    // document for the whole class instead.
    const slot = first.slot as DayPeriodLike["slot"] & { programme?: string; academicYear?: string; semester?: number };
    const sessions = await db.getAll(...(isProgramme(slot)
      ? [college.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(slot.electiveGroupId!, slot.academicYear!, slot.semester!, date, slot.periodNumber, first.slot.electiveBatch))]
      : list.map((p) => college.collection("studentAttendance").doc(electiveSessionId(p.slot.assignmentId, date, p.slot.periodNumber)))));
    const submitted = sessions.every((s) => s.exists && s.get("status") === "SUBMITTED");
    const isOpen = !!first.allocated || (!first.unavailableReason && nowMinutes >= toMin(first.startTime) && nowMinutes < toMin(first.closeTime));
    const phase = isOpen ? "OPEN" : first.unavailableReason || nowMinutes < toMin(first.startTime) ? "UPCOMING" : "ENDED";
    out.push({
      groupId: first.slot.electiveGroupId!, batch: first.slot.electiveBatch!,
      subjectId: first.slot.subjectId ?? "", subjectName: first.slot.subjectName ?? "", subjectCode: first.slot.displayCode ?? "",
      periodNumber: first.slot.periodNumber, startTime: first.startTime, endTime: first.endTime, closeTime: first.closeTime,
      phase, isOpen, submitted, sections: list.map((p) => p.slot.sectionId ?? "").filter(Boolean),
      blocked: first.postingClosed ?? (first.unavailableReason ? UNAVAILABLE_MESSAGES[first.unavailableReason] : null),
    });
  }
  return out.sort((a, b) => a.periodNumber - b.periodNumber);
}
