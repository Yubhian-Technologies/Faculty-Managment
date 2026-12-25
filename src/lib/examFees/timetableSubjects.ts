// A Regular exam fee charges only the subjects a student was actually taught that semester: in the semester's
// curriculum for their branch (loadLiveSemesterSubjects) AND on their section's timetable for that semester.
// The timetable is the live one (slots tagged that semester, plus untagged legacy slots), else - once the semester
// is over and the next timetable replaced it - the semester archive's copy (lib/college/semesterArchive.ts).
// No timetable known at all (no section, nothing live, no archive) = null: the caller keeps the curriculum list,
// so a student is never left with nothing to pay because a timetable is missing.
//
// The same list is shown with the student's attendance for that semester (feeAttendance below).
import { isProgramme } from "@/lib/programmes/rules";
import type { Firestore } from "firebase-admin/firestore";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { loadStudentSemesterRanges } from "@/lib/mentoring/progress";
import { computeStudentAttendanceHistory, STUDENT_SELF_VIEW_CACHE_MS, studentDepartmentsForHistory } from "@/lib/studentAttendance/history";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { istDateKey } from "@/lib/attendance/istTime";
import type { StudentRecord } from "@/types";

type Student = StudentRecord & { id: string };
type SlotLike = { subjectId?: unknown; semester?: unknown; kind?: unknown; counsellorUid?: unknown };

/** Subject ids of a section's timetable periods that belong to `semester` (pure). CRT and counselling periods are not subjects. */
export function slotSubjectIds(slots: SlotLike[], semester: number, opts: { untagged: boolean }): Set<string> {
  const out = new Set<string>();
  for (const s of slots) {
    if (typeof s.subjectId !== "string" || !s.subjectId) continue;
    if (isOverlaySlot(s as { kind?: string | null }) || s.counsellorUid || isProgramme(s as { programme?: unknown })) continue;
    const tagged = s.semester != null && s.semester !== "";
    if (tagged ? Number(s.semester) !== semester : !opts.untagged) continue;
    out.add(s.subjectId);
  }
  return out;
}

/** The subjects on the student's section timetable for `semester`, or null when no timetable for it is known. */
export async function sectionTimetableSubjectIds(db: Firestore, collegeId: string, student: Student, year: number, semester: number): Promise<Set<string> | null> {
  const section = await findCurrentSectionDoc(db, collegeId, student);
  if (!section) return null;
  const college = db.collection("colleges").doc(collegeId);
  const live = (await college.collection("timetableSlots").where("sectionId", "==", section.id).get()).docs.map((d) => d.data() as SlotLike);
  const tagged = slotSubjectIds(live, semester, { untagged: false });
  if (tagged.size > 0) return new Set([...tagged, ...slotSubjectIds(live, semester, { untagged: true })]);

  // The semester's own timetable is gone from the live slots: its archived copy, the latest one first.
  const courseId = String(section.get("courseId") ?? student.courseId ?? "");
  if (courseId) {
    const archives = await college.collection("semesterArchives")
      .where("courseId", "==", courseId).where("year", "==", year).where("semester", "==", semester).get();
    const latest = archives.docs.sort((a, b) => String(b.get("start") ?? "").localeCompare(String(a.get("start") ?? "")));
    for (const a of latest) {
      const copy = await a.ref.collection("sections").doc(section.id).get();
      const slots = ((copy.get("slots") ?? []) as { data?: SlotLike }[]).map((x) => x.data ?? (x as SlotLike));
      const ids = slotSubjectIds(slots, semester, { untagged: true });
      if (ids.size > 0) return ids;
    }
  }
  // Untagged live slots decide only when the section's timetable carries no semester tags at all (a college that
  // never tagged it): with any tag present they belong to the semester running now, not to this one.
  if (live.some((s) => s.semester != null && s.semester !== "")) return null;
  const untagged = slotSubjectIds(live, semester, { untagged: true });
  return untagged.size > 0 ? untagged : null;
}

export interface FeeAttendance {
  from: string;
  to: string;
  subjects: { subjectId: string; held: number; attended: number; percent: number | null }[];
  total: { held: number; attended: number; percent: number | null };
}

const pct = (a: number, h: number) => (h > 0 ? Math.round((a / h) * 10000) / 100 : null);

/** The student's attendance in `semester` for exactly these subjects (display only; null when the semester has no dates yet). */
export async function feeAttendance(db: Firestore, collegeId: string, student: Student, year: number, semester: number, subjectIds: string[]): Promise<FeeAttendance | null> {
  const today = istDateKey(new Date());
  const range = (await loadStudentSemesterRanges(db, collegeId, { ...student, year: Math.max(Number(student.year) || 0, year) }))
    .find((r) => r.semester === semester && (r.year == null || r.year === year));
  if (!range?.startDate || range.startDate > today) return null;
  const to = range.endDate && range.endDate < today ? range.endDate : today;
  const departments = await studentDepartmentsForHistory(db, collegeId, student);
  const history = await computeStudentAttendanceHistory(db, collegeId, student.id, departments, { from: range.startDate, to }, { joinedOn: effectiveJoiningDate(student), cacheMs: STUDENT_SELF_VIEW_CACHE_MS });
  const byId = new Map(history.subjects.map((s) => [s.subjectId, s]));
  const subjects = subjectIds.map((id) => {
    const row = byId.get(id);
    const held = row?.held ?? 0, attended = row?.attend ?? 0;
    return { subjectId: id, held, attended, percent: pct(attended, held) };
  });
  const held = subjects.reduce((t, s) => t + s.held, 0), attended = subjects.reduce((t, s) => t + s.attended, 0);
  return { from: range.startDate, to, subjects, total: { held, attended, percent: pct(attended, held) } };
}
