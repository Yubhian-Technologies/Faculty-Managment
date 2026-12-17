import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import type { ElectiveSlotDoc } from "@/lib/openElectives/slotDisplay";
import { loadFacultySlots } from "@/lib/timetable/facultySlots";

// Elective periods on a student's and a faculty member's own timetable, read from the real timetable slots. A failed
// read hides electives rather than break the regular timetable.

/**
 * Which of a section's timetable slots the student sees. An elective period has a normal slot per batch in the section;
 * the student keeps only their own batch's (or their subject's, until a batch is set). Any other slot is kept.
 * If the enrolments cannot be read, elective slots are hidden rather than shown to the wrong student.
 */
export async function studentSlotFilter(
  db: Firestore, collegeId: string, studentId: string, semester: number | null, knownAcademicYear?: string,
): Promise<(slot: { electiveGroupId?: string; electiveBatch?: string; subjectId?: string }) => boolean> {
  let enrolments: { groupId: string; subjectId: string; electiveBatch: string }[] | null = [];
  try {
    // A caller that has just worked out the college's academic year passes it, so it is not read twice.
    const academicYear = knownAcademicYear ?? await resolveCollegeAcademicYear(db, collegeId);
    const enrolled = await db.collection("colleges").doc(collegeId).collection("openElectiveEnrollments")
      .where("studentId", "==", studentId).where("academicYear", "==", academicYear).get();
    enrolments = enrolled.docs
      .filter((d) => matchesCurrentSemester(d.get("semester") as number, semester))
      .map((d) => ({ groupId: String(d.get("groupId")), subjectId: String(d.get("subjectId")), electiveBatch: String(d.get("electiveBatch") ?? "") }));
  } catch (err) {
    console.error("[openElectives studentSlotFilter]", err);
    enrolments = null;
  }
  return (slot) => {
    if (!slot.electiveGroupId) return true;
    if (!enrolments) return false;
    const mine = enrolments.find((e) => e.groupId === slot.electiveGroupId);
    if (!mine || mine.subjectId !== slot.subjectId) return false;
    return !mine.electiveBatch || mine.electiveBatch === slot.electiveBatch;
  };
}

/**
 * The faculty member's elective periods, folded from their real timetable slots: a batch has a slot in each section its
 * students sit in, shown here as ONE entry per (batch, day, period) listing those sections.
 */
export async function facultyElectiveSlots(
  db: Firestore, collegeId: string, facultyId: string, semester: number | null, opts: { fresh?: boolean } = {},
): Promise<ElectiveSlotDoc[]> {
  try {
    const academicYear = await resolveCollegeAcademicYear(db, collegeId);
    const college = db.collection("colleges").doc(collegeId);
    // The person's slots are shared with the caller's own read of them (lib/timetable/facultySlots.ts).
    const own = await loadFacultySlots(db, collegeId, facultyId, opts);
    const slots = own
      .map((d) => d as unknown as { electiveGroupId?: string; electiveBatch?: string; sectionId: string; day: string; periodNumber: number; semester?: number | null; academicYear?: string; subjectId?: string; subjectName?: string; displayCode?: string; facultyName?: string })
      .filter((s) => !!s.electiveGroupId && !!s.electiveBatch && (!s.academicYear || s.academicYear === academicYear) && matchesCurrentSemester(s.semester, semester));
    if (slots.length === 0) return [];
    const sectionIds = [...new Set(slots.map((s) => s.sectionId))];
    const sectionSnaps = await db.getAll(...sectionIds.map((id) => college.collection("sections").doc(id)));
    const sections = new Map(sectionSnaps.filter((s) => s.exists).map((s) => [s.id, {
      id: s.id, department: String(s.get("department") ?? ""), name: String(s.get("name") ?? ""),
      courseId: String(s.get("courseId") ?? ""), courseName: String(s.get("courseName") ?? ""), year: Number(s.get("year") ?? 0),
    }]));
    const folded = new Map<string, ElectiveSlotDoc>();
    for (const s of slots) {
      const key = `${s.electiveGroupId}_${s.electiveBatch}_${s.day}_${s.periodNumber}`;
      const sec = sections.get(s.sectionId);
      const cur = folded.get(key) ?? {
        id: key, groupId: s.electiveGroupId, academicYear: s.academicYear ?? academicYear, semester: s.semester ?? null, day: s.day, periodNumber: s.periodNumber,
        memberSections: [],
        batches: [{ batch: s.electiveBatch!, facultyId, facultyName: s.facultyName ?? "", subjectId: s.subjectId, subjectName: s.subjectName, subjectCode: s.displayCode }],
      };
      if (sec && !cur.memberSections!.some((m) => m.id === sec.id)) cur.memberSections!.push(sec);
      folded.set(key, cur);
    }
    return [...folded.values()];
  } catch (err) {
    console.error("[openElectives facultyElectiveSlots]", err);
    return [];
  }
}
