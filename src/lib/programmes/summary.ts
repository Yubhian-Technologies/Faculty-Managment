import type { Firestore } from "firebase-admin/firestore";
import { isAttendedMark } from "@/lib/studentAttendance/counting";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { PROGRAMME_ATTENDANCE, programmeKindOf, type ProgrammeKind } from "./rules";
import type { ProgrammeTerm } from "./server";

// Honors / Minor attendance of one class. The same rule as regular classes: a period counts for a student only if
// they are on that session's list, and On Duty counts as attended.

export interface ProgrammeSession { academicYear?: string; semester?: number; date?: string; subjectName?: string; subjectCode?: string; entries: { studentId: string; status: string | null }[] }

/**
 * The posted periods of one class in ONE term. The class id (subject + department) is the same every year, so a query
 * by class alone would read every year's periods and grow each semester; the term's own fields keep it to one
 * semester (equality-only, so no composite index is needed). Should that query ever be refused, it falls back to the
 * old read by class and filters, so a screen never breaks over it.
 */
export async function termSessions(db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm): Promise<(ProgrammeSession & Record<string, unknown>)[]> {
  const col = db.collection("colleges").doc(collegeId).collection(PROGRAMME_ATTENDANCE);
  type Row = ProgrammeSession & Record<string, unknown>;
  try {
    const snap = await col.where("classId", "==", classId).where("academicYear", "==", term.academicYear).where("semester", "==", term.semester).get();
    return snap.docs.map((d) => d.data() as Row);
  } catch (err) {
    console.error("[programme termSessions] term query refused, reading by class", err);
    const snap = await col.where("classId", "==", classId).get();
    return snap.docs.map((d) => d.data() as Row).filter((s) => s.academicYear === term.academicYear && s.semester === term.semester);
  }
}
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

export interface StudentProgrammeRow {
  classId: string;
  kind: ProgrammeKind;
  subjectId: string;
  /** Subject code ("MINOR-II" style codes included); the name when there is none. */
  code: string;
  name: string;
  held: number;
  attended: number;
  percent: number | null;
}

/** One student's tally in one class and term, over the sessions dated inside the range (a null end is open). Pure. */
export function studentTallyInRange(
  sessions: ProgrammeSession[], studentId: string, term: { academicYear: string; semester: number }, range: { from: string | null; to: string | null },
): { held: number; attended: number } {
  const inRange = sessions.filter((s) =>
    s.academicYear === term.academicYear && s.semester === term.semester
    && (!range.from || (s.date ?? "") >= range.from) && (!range.to || (s.date ?? "") <= range.to));
  const t = tallyProgramme(inRange).get(studentId);
  return { held: t?.held ?? 0, attended: t?.attended ?? 0 };
}

/**
 * The Honors / Minor classes a student is in, with their tally over a report range - for the student's own attendance
 * report. Read apart from studentAttendance (the report's total, the tally and every percentage never include it); a class
 * with nothing held in the range is left out, as a regular subject would be.
 */
export async function studentProgrammeRows(
  db: Firestore, collegeId: string, studentId: string, range: { from: string | null; to: string | null },
): Promise<StudentProgrammeRow[]> {
  const college = db.collection("colleges").doc(collegeId);
  const enrolled = await college.collection("openElectiveEnrollments").where("studentId", "==", studentId).get();
  const mine = enrolled.docs.filter((d) => !!programmeKindOf(d.get("programme")));
  if (mine.length === 0) return [];
  // One read per class and term the student is in (never the class's other years).
  const keyOf = (d: FirebaseFirestore.QueryDocumentSnapshot) => `${String(d.get("groupId"))}|${String(d.get("academicYear") ?? "")}|${Number(d.get("semester"))}`;
  const terms = [...new Map(mine.map((d) => [keyOf(d), d] as const)).values()];
  const byTerm = new Map(await Promise.all(terms.map(async (d) => {
    const term = { academicYear: String(d.get("academicYear") ?? ""), semester: Number(d.get("semester")) };
    return [keyOf(d), await termSessions(db, collegeId, String(d.get("groupId")), term)] as const;
  })));
  const rows: StudentProgrammeRow[] = [];
  for (const d of terms) {
    const classId = String(d.get("groupId"));
    const term = { academicYear: String(d.get("academicYear") ?? ""), semester: Number(d.get("semester")) };
    const sessions = byTerm.get(keyOf(d)) ?? [];
    const { held, attended } = studentTallyInRange(sessions, studentId, term, range);
    if (held === 0) continue;
    const named = sessions.find((s) => s.subjectName || s.subjectCode);
    rows.push({
      classId, kind: programmeKindOf(d.get("programme"))!, subjectId: String(d.get("subjectId") ?? ""),
      code: named?.subjectCode || named?.subjectName || "", name: named?.subjectName ?? "",
      held, attended, percent: calcPercent(attended, held),
    });
  }
  return rows.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** The class's submitted sessions of a term: how many were held, and each student's tally. */
export async function classAttendance(db: Firestore, collegeId: string, classId: string, term: ProgrammeTerm) {
  const sessions = await termSessions(db, collegeId, classId, term);
  return { held: sessions.length, byStudent: tallyProgramme(sessions) };
}
