import { usableDocIds } from "@/lib/firestore/reservedIds";
import type { Firestore } from "firebase-admin/firestore";
import type { TeachingAssignment, TimetableSlot } from "@/types";
import { resolveSubstituteSlotsForDate } from "@/lib/leave/periodCoverage";
import { isGivenAway, pickOwnAssignment, virtualSlotFor, type AdjustableSlot, type LegInForce } from "@/lib/classAdjustments/rules";
import { classAdjustmentLegsOn } from "@/lib/classAdjustments/inForce";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { midEndedAssignmentIds } from "@/lib/timetable/slotScope";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { effectiveLabBatch, isLabSubjectType, loadLabBatchModes } from "@/lib/students/labBatchMode";

// How a leave substitute takes each period they cover on a date:
//  - LAB: the absent faculty's lab period is always taken AS IT IS - their lab subject and their batch only,
//    attendance only - even when the substitute teaches that section. Turning it into the substitute's own subject
//    lost the batch (the whole section was listed, or marking was refused beside a parallel lab). Not for a lab slot
//    the absent faculty had taken over through Adjust a Class: that period is their own subject.
//  - COUNSELLING: likewise always the absent counsellor's period - their students, attendance only. A substitute who
//    counsels the same section in that period keeps their own students and takes the absent ones too.
//  - CRT: stays CRT (attendance only); and a substitute's own CRT period is never "their subject" for another class.
//  - TAKEN OVER (the absent faculty had it from a colleague through Adjust a Class): a substitute who doesn't teach
//    the section marks attendance under the subject the absent faculty was taking it for.
//  - OWN SUBJECT (any other period): the substitute holds a current teaching assignment on that section -> they teach their own subject
//    (a virtual slot under their assignment, like "Adjust / Swap a Class"; class work + attendance go to their subject).
//    Teaching two subjects there: the theory one first, then by name. Never their LAB there: a theory period would turn
//    into a lab (with its batch). Teaching only a lab in that section, they mark attendance only (below).
//  - CO-TEACHER: they teach the SAME subject in that section in that very period (a lab two faculty share). Run for
//    the whole section (or the same lab batch) they already have the class - nothing is added; split into batches
//    (each takes their own), they also get the absent faculty's period for that batch (attendance only, like below).
//  - CRT IN THE CLASS: CRT runs in that section in that very period and the substitute is already there for it (the CRT
//    trainer covering the subject faculty, or the subject faculty covering the trainer) -> nothing is added; they already
//    have the class.
//  - ATTENDANCE ONLY: they don't teach that section (another department, no subject) -> they mark attendance under
//    the absent faculty's subject, as before, with no Record of the Class Work needed (the session is flagged).

/** An attendance-only period. `coverFor` / `handedOverFrom` are set on one the absent faculty had taken over: it is
 *  built from their adjustment, so the colleague's slot under it must not count as a second class. */
export type CoverSlot = TimetableSlot & {
  id: string;
  coverFor?: { originalFacultyId: string; originalFacultyName: string };
  handedOverFrom?: { facultyId: string; subjectName: string };
};

export interface SubstituteDay {
  ownSubject: AdjustableSlot[];
  attendanceOnly: CoverSlot[];
}

const EMPTY: SubstituteDay = { ownSubject: [], attendanceOnly: [] };

export { pickOwnAssignment };

/** The taken-over period as the absent faculty was taking it (their assignment and subject), for a substitute to
 *  mark. The colleague's own slot can't be used: the adjustment removes it from everyone but the taker. */
function takenCover(leg: LegInForce, slot: TimetableSlot, original: { originalFacultyId: string; originalFacultyName: string }, collegeId: string): CoverSlot {
  const period = virtualSlotFor(leg, collegeId);
  delete period.adjustedFrom; // a cover, not the substitute's own "Adjust a Class" period
  return {
    ...(period as CoverSlot),
    ...(slot.midScope != null ? { midScope: slot.midScope } : {}),
    coverFor: original,
    handedOverFrom: { facultyId: leg.fromFacultyId, subjectName: leg.fromSubjectName },
  };
}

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
  const midEnded = await midEndedAssignmentIds(db, collegeId, dateISO);
  for (const d of mineSnap.docs) {
    const a = { ...(d.data() as TeachingAssignment), id: d.id };
    if (a.isPast || !a.sectionId || midEnded.has(a.id)) continue;
    if ((await status(a)) !== "CURRENT") continue;
    bySection.set(a.sectionId, [...(bySection.get(a.sectionId) ?? []), a]);
  }
  const out: SubstituteDay = { ownSubject: [], attendanceOnly: [] };
  const slots = slotSnaps.filter((x) => x.exists).map((x) => ({ id: x.id, ...x.data() }) as TimetableSlot & { id: string });
  // Their own slots in the covered sections (to see whether they co-teach the very period), and the lab batch setup.
  const sameClass = new Map<string, TimetableSlot & { id: string }>();
  // Counselling is never "the same class": each counsellor has their own students.
  const coSlots = slots.filter((sl) => !sl.counsellorUid && (bySection.get(sl.sectionId) ?? []).some((a) => a.subjectId === sl.subjectId));
  // CRT in the class: a covered CRT period, or a covered period in a section where the substitute runs CRT (their CRT
  // assignment, whatever semester it reads as). Their own slots are read only then.
  const crtSections = new Set(mineSnap.docs.filter((d) => d.id.startsWith("crt_") || d.get("crt") === true).map((d) => d.get("sectionId") as string));
  const crtCheck = slots.filter((sl) => !sl.counsellorUid && (isOverlaySlot(sl) || crtSections.has(sl.sectionId)));
  const crtInClass = new Set<string>();
  if (coSlots.length || crtCheck.length) {
    const theirs = (await collegeRef.collection("timetableSlots").where("facultyId", "==", substituteFacultyId).get()).docs
      .map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string });
    for (const sl of coSlots) {
      const mine = theirs.find((t) => t.sectionId === sl.sectionId && t.subjectId === sl.subjectId && t.day === sl.day && t.periodNumber === sl.periodNumber);
      if (mine) sameClass.set(sl.id, mine);
    }
    for (const sl of crtCheck) {
      if (sameClass.has(sl.id)) continue;
      const there = theirs.some((t) => t.id !== sl.id && t.sectionId === sl.sectionId && t.day === sl.day && t.periodNumber === sl.periodNumber
        && (isOverlaySlot(t) || isOverlaySlot(sl)) && (!t.activeFrom || dateISO >= t.activeFrom) && (!t.activeTo || dateISO <= t.activeTo));
      if (there) crtInClass.add(sl.id);
    }
  }
  const modes = sameClass.size ? await loadLabBatchModes(db, collegeId, [...sameClass.keys()].map((id) => { const sl = slots.find((x) => x.id === id)!; return { sectionId: sl.sectionId, subjectId: sl.subjectId }; })) : null;
  // Which subjects are labs: the periods that stay the absent faculty's, and the substitute's own subjects that can't
  // take a theory period. (An assignment doc stores no subject type, so it is read from the subject.)
  const candidates = slots.filter((sl) => !sameClass.has(sl.id) && bySection.has(sl.sectionId));
  const subjectIds = usableDocIds(new Set(candidates.flatMap((sl) => [sl.subjectId, ...bySection.get(sl.sectionId)!.map((a) => a.subjectId)])));
  const labSubjects = new Set(subjectIds.length
    ? (await db.getAll(...subjectIds.map((id) => collegeRef.collection("subjects").doc(id)))).filter((s) => isLabSubjectType(s.get("type"))).map((s) => s.id)
    : []);
  // Periods of these slots handed to someone that day, and who took each (a login, to match the person on leave).
  const handedOver = slots.length
    ? (await classAdjustmentLegsOn(db, collegeId, dateISO, opts)).filter((leg) => slots.some((sl) => isGivenAway(sl, [leg])))
    : [];
  const takerIds = [...new Set(handedOver.map((leg) => leg.toFacultyId))];
  const takerLogin = new Map(takerIds.length
    ? (await db.getAll(...takerIds.map((id) => collegeRef.collection("facultyMembers").doc(id)))).map((s) => [s.id, s.get("userUid") as string | undefined] as const)
    : []);
  for (const slot of slots) {
    if (crtInClass.has(slot.id)) continue;
    const original = covering.get(slot.id)!;
    const mine = sameClass.get(slot.id);
    if (mine && modes) {
      const at = { day: slot.day, periodNumber: slot.periodNumber };
      const hers = effectiveLabBatch(slot.labBatch, modes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, at) ?? "";
      const his = effectiveLabBatch(mine.labBatch, modes, mine.sectionId, mine.subjectId, mine.facultyId, mine.batchPinned, at) ?? "";
      // Same class (whole section, or the same batch): they already teach it - nothing to add.
      if (hers === his) continue;
      // Split lab: they also mark the absent faculty's batch.
      out.attendanceOnly.push(slot);
      continue;
    }
    // Whether this slot was handed over that day - and if the person on leave is who took it.
    const givenLegs = handedOver.filter((leg) => isGivenAway(slot, [leg]));
    const takenLeg = givenLegs.find((leg) => takerLogin.get(leg.toFacultyId) === original.originalFacultyId || leg.toFacultyId === original.originalFacultyId);
    // A lab or counselling period of the absent faculty's own stays theirs (their batch / students).
    // So does a class the absent faculty takes for several sections at once (an elective batch, or one subject in the
    // same period of several sections): one list of theirs, never one of the substitute's subjects per section.
    const combined = !!(slot.electiveGroupId && slot.electiveBatch) || slots.some((o) => o.id !== slot.id && o.sectionId !== slot.sectionId
      && o.day === slot.day && o.periodNumber === slot.periodNumber && o.subjectId === slot.subjectId
      && covering.get(o.id)!.originalFacultyId === original.originalFacultyId);
    const absentGroup = !givenLegs.length && (labSubjects.has(slot.subjectId) || !!slot.counsellorUid || combined);
    // A CRT period stays CRT, whatever the substitute teaches in that section.
    const own = absentGroup || isOverlaySlot(slot) ? null : pickOwnAssignment((bySection.get(slot.sectionId) ?? []).filter((a) => !labSubjects.has(a.subjectId)));
    if (!own) { out.attendanceOnly.push(takenLeg ? takenCover(takenLeg, slot, original, collegeId) : slot); continue; }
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
