import type { Firestore } from "firebase-admin/firestore";
import { isAttendedMark } from "@/lib/studentAttendance/counting";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { PROGRAMME_ATTENDANCE } from "./rules";
import type { ProgrammeTerm } from "./server";

// Honors / Minor attendance of one class. The same rule as regular classes: a period counts for a student only if
// they are on that session's list, and On Duty counts as attended.

export interface ProgrammeSession { academicYear?: string; semester?: number; entries: { studentId: string; status: string | null }[] }
export interface ProgrammeTally { held: number; attended: number; percentage: number }

export function tallyProgramme(sessions: ProgrammeSession[]): Map<string, ProgrammeTally> {
  const out = new Map<string, ProgrammeTally>();
  for (const s of sessions) {
    for (const e of s.entries) {
      const t = out.get(e.studentId) ?? { held: 0, attended: 0, percentage: 0 };
      t.held += 1;
      if (isAttendedMark(e.status)) t.attended += 1;
      t.percentage = calcPercent(t.attended, t.held) ?? 0;
      out.set(e.studentId, t);
    }
  }
  return out;
}

/** The class's submitted sessions of a term: how many were held, and each student's tally. */
export async function classAttendance(db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm) {
  const snap = await db.collection("colleges").doc(collegeId).collection(PROGRAMME_ATTENDANCE).where("classId", "==", classId).get();
  const sessions = snap.docs.map((d) => d.data() as ProgrammeSession).filter((s) => s.academicYear === term.academicYear && s.semester === term.semester);
  return { held: sessions.length, byStudent: tallyProgramme(sessions) };
}
