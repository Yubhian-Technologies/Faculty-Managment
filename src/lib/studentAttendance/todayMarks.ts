import type { Firestore } from "firebase-admin/firestore";
import { sharedCached } from "@/lib/cache/sharedCache";
import { PROGRAMME_ATTENDANCE } from "@/lib/programmes/rules";
import type { CompactMark, DaySession } from "./todayStatus";
import type { StudentAttendanceSession } from "@/types";

// The marks behind "Today Attendance". One section's submitted sessions of the day (one document per marked period) are
// read once a minute for the WHOLE section and shared by all its students and every server instance, never once per
// student. Display only: a mark reaches students within about a minute. The result holds every classmate's mark, so it
// must never be sent to a browser: buildTodayAttendance picks the one student out.

export const TODAY_MARKS_TTL_MS = 60_000;
const FIELDS = ["status", "periodNumber", "subjectId", "subjectName", "subjectCode", "facultyName", "labBatch", "entries"] as const;

function compact(d: Partial<StudentAttendanceSession>, programme: boolean): DaySession | null {
  if (d.status !== "SUBMITTED" || typeof d.periodNumber !== "number") return null;
  const marks: Record<string, CompactMark> = {};
  for (const e of d.entries ?? []) {
    marks[e.studentId] = { status: e.status, ...(e.locked ? { locked: e.locked } : {}), ...(e.lockLabel ? { lockLabel: e.lockLabel } : {}) };
  }
  return {
    periodNumber: d.periodNumber, subjectId: d.subjectId ?? "", subjectName: d.subjectName ?? "", subjectCode: d.subjectCode ?? "",
    facultyName: d.facultyName ?? "", labBatch: d.labBatch ?? "", ...(programme ? { programme: true } : {}), marks,
  };
}
const present = (s: DaySession | null): s is DaySession => s !== null;

/** The section's submitted sessions of `date` (index: status + sectionId + date). */
export function sectionDayMarks(db: Firestore, collegeId: string, sectionId: string, date: string): Promise<DaySession[]> {
  return sharedCached(`sectionDayMarks|${collegeId}|${sectionId}|${date}`, TODAY_MARKS_TTL_MS, async () => {
    const snap = await db.collection("colleges").doc(collegeId).collection("studentAttendance")
      .where("status", "==", "SUBMITTED").where("sectionId", "==", sectionId).where("date", "==", date)
      .select(...FIELDS).get();
    return snap.docs.map((d) => compact(d.data() as Partial<StudentAttendanceSession>, false)).filter(present);
  });
}

/** Honors / Minor sessions by document id (kept apart from studentAttendance): one read per class period, shared by its students. */
export async function programmeDayMarks(db: Firestore, collegeId: string, ids: string[]): Promise<DaySession[]> {
  const col = db.collection("colleges").doc(collegeId).collection(PROGRAMME_ATTENDANCE);
  const lists = await Promise.all([...new Set(ids)].map((id) =>
    sharedCached(`programmeDayMarks|${collegeId}|${id}`, TODAY_MARKS_TTL_MS, async () => {
      const snap = await col.doc(id).get();
      const s = snap.exists ? compact(snap.data() as Partial<StudentAttendanceSession>, true) : null;
      return s ? [s] : [];
    })));
  return lists.flat();
}
