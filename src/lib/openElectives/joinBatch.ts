import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { matchesCurrentSemester, resolveRequestedSemester } from "@/lib/college/semester";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import {
  batchAssignmentId, electiveAssignments, electiveScope, inAcademicYear, type BatchSection,
} from "@/lib/openElectives/batchRoster";
import { memberSectionsLabel } from "@/lib/openElectives/slotDisplay";
import { loadTimingLookup } from "@/lib/timetable/facultyOverlap";
import { makeLiveSlotPredicate } from "@/lib/timetable/liveSlots";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { pinSlotsBatchWithChecks } from "@/lib/timetable/pinSlot";

// A late joiner of a batch that already has its faculty. If their section already has the batch's class there is
// nothing to create; otherwise the section gets its own assignment and the batch's periods, copied from a section
// that already has them. Returns why that could not be done, or null.

type Slot = {
  assignmentId: string; sectionId: string; day: string; periodNumber: number; semester?: number | null; academicYear?: string;
  electiveGroupId?: string; kind?: string; classroom?: string | null; labBatch?: string; labId?: string;
};

export async function ensureSectionInBatch(
  db: Firestore, collegeId: string,
  q: { groupId: string; subjectId: string; batch: string; academicYear: string; semester: number; section: BatchSection },
  actor: { uid: string; name: string },
): Promise<string | null> {
  const college = db.collection("colleges").doc(collegeId);
  const { section, academicYear, semester, batch, groupId } = q;
  const ofBatch = (await electiveAssignments(db, collegeId, groupId))
    .filter((a) => a.subjectId === q.subjectId && a.batch === batch && a.semester === semester && inAcademicYear(a, academicYear));
  const perSection = ofBatch.filter((a) => !!a.sectionId);
  const existing = perSection.find((a) => a.sectionId === section.id);
  const others = perSection.filter((a) => a.sectionId !== section.id);
  if (others.length === 0) return existing ? null : `Batch ${batch} has no class to join. Assign its faculty again`;

  const slotsCol = college.collection("timetableSlots");
  const live = (s: Slot) => !isOverlaySlot(s) && matchesCurrentSemester(s.semester ?? null, semester) && matchesCurrentAcademicYear(s.academicYear, academicYear);
  const slotsOf = async (field: "assignmentId" | "sectionId", value: string) =>
    (await slotsCol.where(field, "==", value).get()).docs.map((d) => d.data() as Slot).filter(live);
  if (existing && (await slotsOf("assignmentId", existing.id)).length > 0) return null;

  // The section that has the most of the batch's periods is the pattern.
  const patterns = await Promise.all(others.map(async (a) => ({ a, slots: await slotsOf("assignmentId", a.id) })));
  const source = patterns.sort((x, y) => y.slots.length - x.slots.length)[0];
  // Already assigned but nothing on the timetable to copy: placing the batch later covers this section too.
  if (existing && source.slots.length === 0) return null;

  const semCheck = await resolveRequestedSemester(db, collegeId, section.courseId, section.year, semester, undefined, { forWrite: true });
  if (!semCheck.ok) return semCheck.error;

  const mine = await slotsOf("sectionId", section.id);
  const clash = source.slots.find((s) => mine.some((m) => m.day === s.day && m.periodNumber === s.periodNumber && m.electiveGroupId !== groupId));
  if (clash) return `Section ${section.name} already has another class on ${clash.day} period ${clash.periodNumber}`;

  const ref = college.collection("teachingAssignments").doc(existing?.id
    ?? batchAssignmentId(electiveScope(groupId, q.subjectId, academicYear), batch, semester, section.id));
  const template = (await college.collection("teachingAssignments").doc(source.a.id).get()).data() as Record<string, unknown>;
  const now = new Date();
  const assignment: Record<string, unknown> = {
    ...template,
    courseId: section.courseId, courseName: section.courseName, year: section.year, sectionId: section.id, sectionName: section.name,
    department: section.department, electiveYear: academicYear,
    assignedBy: actor.uid, assignedByName: actor.name, createdAt: now, updatedAt: now,
  };
  if (!existing) await ref.set(assignment);

  if (source.slots.length > 0) {
    const [{ lookup }, deptIndex] = await Promise.all([loadTimingLookup(db, collegeId, []), loadDepartmentIndex(db, collegeId)]);
    const isLiveSlot = makeLiveSlotPredicate(lookup, academicYear);
    const pinned = await pinSlotsBatchWithChecks(source.slots.map((s) => ({
      db, collegeId, assignmentId: ref.id,
      facultyId: String(assignment.facultyId), facultyName: String(assignment.facultyName ?? ""),
      courseId: section.courseId, year: section.year, sectionId: section.id, department: section.department,
      subjectId: q.subjectId, subjectName: String(assignment.subjectName ?? ""),
      day: s.day, periodNumber: s.periodNumber, classroom: s.classroom ?? null,
      ...(s.labId ? { labId: s.labId } : {}), ...(s.labBatch ? { labBatch: s.labBatch } : {}),
      // The faculty is already in this class at this time with the other sections, so that is not a clash.
      allowSplit: true, confirmOverlap: true, semester, currentAcademicYear: academicYear, isLiveSlot, timingLookup: lookup,
      stamp: (data: Record<string, unknown>) => ({ ...stampDepartmentIds(data, deptIndex), electiveGroupId: groupId, electiveBatch: batch }),
      writer: actor.uid,
    })));
    if (!pinned.ok) {
      if (!existing) await ref.delete();
      return pinned.error;
    }
  }

  // The faculty's one load row names every section of the batch.
  const load = ofBatch.find((a) => !a.sectionId);
  if (load) {
    const ids = [...new Set([...others.map((a) => a.sectionId), section.id])];
    const snaps = await db.getAll(...ids.map((id) => college.collection("sections").doc(id)));
    await college.collection("teachingAssignments").doc(load.id).update({
      section: memberSectionsLabel(snaps.filter((s) => s.exists).map((s) => ({
        id: s.id, department: String(s.get("department") ?? ""), name: String(s.get("name") ?? ""),
        courseId: String(s.get("courseId") ?? ""), courseName: String(s.get("courseName") ?? ""), year: Number(s.get("year") ?? 0),
      }))),
      updatedAt: now,
    });
  }
  return null;
}
