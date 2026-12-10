import type { Firestore } from "firebase-admin/firestore";
import type { TeachingAssignment, TimetableSlot } from "@/types";
import { resolveSubstituteSlotsForDate } from "@/lib/leave/periodCoverage";
import { pickOwnAssignment, virtualSlotFor, type AdjustableSlot } from "@/lib/classAdjustments/rules";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";

// How a leave substitute takes each period they cover on a date:
//  - OWN SUBJECT: the substitute holds a current teaching assignment on that section -> they teach their own subject
//    (a virtual slot under their assignment, like "Adjust / Swap a Class"; class work + attendance go to their subject).
//    Teaching two subjects there: the theory one first, then by name.
//  - CO-TEACHER: they teach the SAME subject in that section in that very period (a lab two faculty share). Run for
//    the whole section (or the same lab batch) they already have the class - nothing is added; split into batches
//    (each takes their own), they also get the absent faculty's period for that batch (attendance only, like below).
//  - ATTENDANCE ONLY: they don't teach that section (another department, no subject) -> they mark attendance under
//    the absent faculty's subject, as before, with no Record of the Class Work needed (the session is flagged).

export interface SubstituteDay {
  ownSubject: AdjustableSlot[];
  attendanceOnly: (TimetableSlot & { id: string })[];
}

const EMPTY: SubstituteDay = { ownSubject: [], attendanceOnly: [] };

export { pickOwnAssignment };

export async function substituteDay(db: Firestore, collegeId: string, substituteFacultyId: string, dateISO: string, opts: { fresh?: boolean } = {}): Promise<SubstituteDay> {
  const covering = await resolveSubstituteSlotsForDate(db, collegeId, substituteFacultyId, dateISO, opts);
  if (covering.size === 0) return EMPTY;
  const collegeRef = db.collection("colleges").doc(collegeId);
  const [slotSnaps, mineSnap] = await Promise.all([
    db.getAll(...[...covering.keys()].map((id) => collegeRef.collection("timetableSlots").doc(id))),
    collegeRef.collection("teachingAssignments").where("facultyId", "==", substituteFacultyId).get(),
  ]);
  const bySection = new Map<string, (TeachingAssignment & { id: string })[]>();
  // "Teaches that section" = this semester's assignments only (a finished semester's subject is not taught now).
  const status = assignmentSemesterClassifier(db, collegeId);
  for (const d of mineSnap.docs) {
    const a = { ...(d.data() as TeachingAssignment), id: d.id };
    if (a.isPast || !a.sectionId) continue;
    if ((await status(a)) !== "CURRENT") continue;
    bySection.set(a.sectionId, [...(bySection.get(a.sectionId) ?? []), a]);
  }
  const out: SubstituteDay = { ownSubject: [], attendanceOnly: [] };
  const slots = slotSnaps.filter((x) => x.exists).map((x) => ({ id: x.id, ...x.data() }) as TimetableSlot & { id: string });
  // Their own slots in the covered sections (to see whether they co-teach the very period), and the lab batch setup.
  const sameClass = new Map<string, TimetableSlot & { id: string }>();
  const coSlots = slots.filter((sl) => (bySection.get(sl.sectionId) ?? []).some((a) => a.subjectId === sl.subjectId));
  if (coSlots.length) {
    const theirs = (await collegeRef.collection("timetableSlots").where("facultyId", "==", substituteFacultyId).get()).docs
      .map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string });
    for (const sl of coSlots) {
      const mine = theirs.find((t) => t.sectionId === sl.sectionId && t.subjectId === sl.subjectId && t.day === sl.day && t.periodNumber === sl.periodNumber);
      if (mine) sameClass.set(sl.id, mine);
    }
  }
  const modes = sameClass.size ? await loadLabBatchModes(db, collegeId, [...sameClass.keys()].map((id) => { const sl = slots.find((x) => x.id === id)!; return { sectionId: sl.sectionId, subjectId: sl.subjectId }; })) : null;
  for (const slot of slots) {
    const original = covering.get(slot.id)!;
    const mine = sameClass.get(slot.id);
    if (mine && modes) {
      const at = { day: slot.day, periodNumber: slot.periodNumber };
      const hers = effectiveLabBatch(slot.labBatch, modes, slot.sectionId, slot.subjectId, slot.facultyId, slot.isPinned, at) ?? "";
      const his = effectiveLabBatch(mine.labBatch, modes, mine.sectionId, mine.subjectId, mine.facultyId, mine.isPinned, at) ?? "";
      // Same class (whole section, or the same batch): they already teach it - nothing to add.
      if (hers === his) continue;
      // Split lab: they also mark the absent faculty's batch.
      out.attendanceOnly.push(slot);
      continue;
    }
    const own = pickOwnAssignment(bySection.get(slot.sectionId) ?? []);
    if (!own) { out.attendanceOnly.push(slot); continue; }
    out.ownSubject.push({
      ...virtualSlotFor({
        adjustmentId: "LEAVE", slotId: slot.id, day: slot.day, periodNumber: slot.periodNumber,
        department: slot.department, courseId: slot.courseId, year: slot.year, semester: slot.semester ?? undefined,
        sectionId: slot.sectionId, sectionName: own.sectionName ?? "", classroom: slot.classroom,
        fromFacultyId: original.originalFacultyId, fromFacultyName: original.originalFacultyName,
        fromAssignmentId: slot.assignmentId, fromSubjectId: slot.subjectId, fromSubjectName: slot.subjectName,
        toFacultyId: substituteFacultyId, toFacultyName: own.facultyName ?? "", toAssignmentId: own.id,
        toSubjectId: own.subjectId, toSubjectName: own.subjectName,
      }, collegeId),
      // Keep the mid-scope of the original slot (activeSlotsOn).
      ...(slot.midScope != null ? { midScope: slot.midScope } : {}),
    } as AdjustableSlot);
  }
  return out;
}
