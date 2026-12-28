import type { Firestore } from "firebase-admin/firestore";
import { cachedValue } from "@/lib/firestore/sharedReads";
import type { MidTimetable } from "@/types";

// No class work on Mid exam days: a date that has an exam in any PUBLISHED Mid timetable of a course + year is closed
// for that whole course + year, all day - every branch, whether or not it has a paper that day. Other years go on.
// Read through the class-day check (lib/studentAttendance/classDay.ts), so Mark Attendance, the write gate, the
// not-posted alerts, leave cover and class adjustments all follow. Drafts close nothing.

export const MID_EXAM_REASON = "Mid Examinations";

export interface MidExamDay {
  dateKey: string;
  year: number;
  courseIds: string[];
}

export function examDaysOf(timetables: Pick<MidTimetable, "courseIds" | "year" | "slots" | "status">[]): MidExamDay[] {
  const out = new Map<string, MidExamDay>();
  for (const t of timetables) {
    if (t.status !== "PUBLISHED" || !t.courseIds?.length) continue;
    for (const s of t.slots ?? []) {
      out.set(`${s.date}|${t.year}|${t.courseIds.join()}`, { dateKey: s.date, year: Number(t.year), courseIds: t.courseIds });
    }
  }
  return [...out.values()];
}

/** Is `who` (a class: course + year) writing on the date? Without a course nothing matches - a college-wide question
 *  is never closed by exams, because the other years have class. */
export function writesMidOn(days: MidExamDay[] | undefined, dateKey: string, who?: { courseId?: string; year: number } | null): boolean {
  if (!who?.courseId) return false;
  return !!days?.some((d) => d.dateKey === dateKey && d.year === who.year && d.courseIds.includes(who.courseId!));
}

/** The college's published exam days, cached 60 s. A failed read = none (never hides classes). */
export function loadMidExamDays(db: Firestore, collegeId: string): Promise<MidExamDay[]> {
  return cachedValue(`midExamDays/${collegeId}`, process.env.FIRESTORE_EMULATOR_HOST ? 0 : 60_000, async () => {
    const snap = await db.collection("colleges").doc(collegeId).collection("midTimetables").where("status", "==", "PUBLISHED").get();
    return examDaysOf(snap.docs.map((d) => d.data() as MidTimetable));
  }).catch(() => []);
}
