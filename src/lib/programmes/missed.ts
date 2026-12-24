import type { Firestore } from "firebase-admin/firestore";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { classHodUids, checkLatePeriod, lateMarkDays } from "@/lib/studentAttendance/lateMarkServer";
import { lateMarkDates } from "@/lib/studentAttendance/lateMark";
import { resolveAcademicYearForDate } from "@/lib/studentAttendance/academicYearWindow";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { notify, notifyRole } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { classRef, college, type ProgrammeClassDoc } from "./server";
import { isProgramme, PROGRAMME_BATCH, programmeAttendanceId, programmeKindOf, PROGRAMME_ATTENDANCE, PROGRAMME_LABELS } from "./rules";

export interface MissedProgrammePeriod {
  classId: string;
  /** The batch of the class this period belongs to ("1" for a class never split). */
  batch: string;
  date: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  kind: string;
  blocked: string | null;
}

/** The faculty member's Honors / Minor periods of the Late Marking days whose posting closed and were never submitted. */
export async function missedProgrammePeriods(
  db: Firestore, collegeId: string, who: { uid: string; facultyMemberId: string }, now: Date = new Date(),
): Promise<{ days: number; periods: MissedProgrammePeriod[] }> {
  const days = await lateMarkDays(db, collegeId);
  if (days <= 0) return { days, periods: [] };
  const c = college(db, collegeId);
  const taught = await c.collection("teachingAssignments").where("facultyId", "==", who.facultyMemberId).get();
  // Nobody without a programme class pays for the day-by-day timetable reads below.
  const own = new Set(taught.docs.filter((d) => d.get("programme") && d.get("sectionId")).map((d) => d.id));
  if (own.size === 0) return { days, periods: [] };

  const today = istDateKey(now);
  const clock = istTimeHHMM(now);
  const out: MissedProgrammePeriod[] = [];
  for (const date of lateMarkDates(today, days)) {
    const periods = (await getFacultyPeriodsForDate(db, collegeId, who.facultyMemberId, date, new Map(), { semesterOnDate: date !== today, now, sharedSlots: true }))
      .filter((p) => isProgramme(p.slot as { programme?: unknown }) && own.has(p.slot.assignmentId) && !p.unavailableReason && (date !== today || clock >= p.closeTime));
    const seen = new Set<string>();
    for (const p of periods) {
      const slot = p.slot as typeof p.slot & { electiveGroupId: string; programme: string; semester: number };
      const batch = String((slot as { electiveBatch?: string }).electiveBatch ?? PROGRAMME_BATCH);
      const key = `${slot.electiveGroupId}|${batch}|${slot.periodNumber}`;
      // One class sits in several sections: one row.
      if (seen.has(key)) continue;
      seen.add(key);
      const academicYear = await resolveAcademicYearForDate(db, collegeId, date, now);
      const done = await c.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(slot.electiveGroupId, academicYear, slot.semester, date, slot.periodNumber, batch)).get();
      if (done.exists) continue;
      const check = await checkLatePeriod(db, collegeId, who, slot.assignmentId, date, slot.periodNumber, now);
      const kind = programmeKindOf(slot.programme);
      out.push({
        classId: slot.electiveGroupId, batch, date, periodNumber: slot.periodNumber, startTime: p.startTime, endTime: p.endTime,
        subjectName: slot.subjectName ?? "", kind: kind ? PROGRAMME_LABELS[kind] : "", blocked: check.ok ? null : check.message,
      });
    }
  }
  return { days, periods: out };
}

/** After a late posting: the offering department's HOD is told (the Principal when that HOD posted it). */
export async function notifyProgrammeLate(
  db: Firestore, collegeId: string,
  s: { facultyName: string; subjectName: string; kind: string; periodNumber: number; date: string; reason: string; notCheckedIn: boolean; classId: string; academicYear: string; semester: number },
  markerUid: string,
): Promise<void> {
  try {
    const klass = (await classRef(db, collegeId, s.classId, s).get()).data() as ProgrammeClassDoc | undefined;
    if (!klass) return;
    const message = `${s.facultyName || "A faculty member"} marked ${s.subjectName} (${s.kind}, Period ${s.periodNumber}) for ${dmy(s.date)} late${s.notCheckedIn ? " - not checked in that day" : ""}. Reason: ${s.reason}`;
    const hods = (await classHodUids(db, collegeId, klass.department, klass.year)).filter((u) => u !== markerUid);
    if (hods.length === 0) {
      await notifyRole(db, collegeId, "PRINCIPAL", "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/principal/attendance-completion");
      return;
    }
    for (const uid of hods) await notify(db, collegeId, uid, "STUDENT_ATTENDANCE_MARKED_LATE", "Class Attendance Marked Late", message, "/hod/attendance-completion");
  } catch (err) {
    console.error("[programme late notify]", err);
  }
}
