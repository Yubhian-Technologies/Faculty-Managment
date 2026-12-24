import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { bumpGuards, facultyGuard, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import type { SlotIdentity } from "@/lib/timetable/liveSlots";
import { describeCell, findOverlap, type TimedCell, type TimingLookup } from "@/lib/timetable/facultyOverlap";
import { splitCapLifted } from "@/lib/openElectives/splitCap";
import { isProgramme } from "@/lib/programmes/rules";

// Pinning one slot straight into a section's published timetable (POST
// /api/college/timetable-slots). The daily-cap and cell-taken checks were
// queries followed by a separate add(), so two pins landing together could
// both pass; and it carried a comment that no faculty-clash check was needed
// because years run their own timings - which is true of period NUMBERS, not of
// clock times. It now applies the one shared overlap rule
// (lib/timetable/facultyOverlap.ts) and does check + write in one transaction
// under the section's and the faculty member's guard documents, which every
// other slot writer (assignment creation, publish) takes too.

export interface PinSlotInput {
  db: Firestore;
  collegeId: string;
  assignmentId: string;
  facultyId: string;
  facultyName: string;
  courseId: string;
  year: number;
  sectionId: string;
  subjectId: string;
  subjectName: string;
  department: string;
  day: string;
  periodNumber: number;
  classroom?: string | null;
  labBatch?: string;
  /** A lab the route has already checked; `classroom` then carries its display name (see TimetableSlot.labId). */
  labId?: string;
  allowSplit?: boolean;
  /** A Honors / Minor period: shares a cell only with other such periods (lib/programmes/clash.ts has checked the students). */
  programme?: string;
  semester: number | null;
  currentAcademicYear: string;
  isLiveSlot: (slot: SlotIdentity) => boolean;
  /** Optional timing resolver; when provided without `confirmOverlap`, warns on wall-clock overlaps across sections. */
  timingLookup?: TimingLookup;
  confirmOverlap?: boolean;
  /** Extra fields stamped onto the slot document (e.g. department ids). */
  stamp?: (data: Record<string, unknown>) => Record<string, unknown>;
  writer: string;
  now?: Date;
}

export type PinSlotOutcome =
  | { ok: true; id: string }
  | { ok: false; error: string; code?: "FACULTY_OVERLAP"; warning?: true };

export type PinSlotsBatchOutcome =
  | { ok: true; ids: string[] }
  | { ok: false; error: string; code?: "FACULTY_OVERLAP"; warning?: true };

type StoredSlot = SlotIdentity & { facultyId: string; day: string; periodNumber: number; sectionId: string; subjectId: string };

async function validateCellAndOverlap(
  tx: FirebaseFirestore.Transaction,
  collegeRef: FirebaseFirestore.DocumentReference,
  item: PinSlotInput,
  assignmentSnap: FirebaseFirestore.DocumentSnapshot,
  facultyLive: (StoredSlot & { id: string })[],
  cellSnap: FirebaseFirestore.QuerySnapshot,
): Promise<Exclude<PinSlotOutcome, { ok: true }> | null> {
  if (!assignmentSnap.exists) return { ok: false, error: "Teaching assignment not found. It may have been deleted." };

  const periodNumber = Number(item.periodNumber);
  const { day } = item;

  // Same-semester / same-session occupants of this exact cell.
  const cellSlotsNow = cellSnap.docs
    .map((d) => d.data() as StoredSlot)
    .filter((s) => !isOverlaySlot(s as { kind?: string }) && matchesCurrentSemester(s.semester, item.semester) && matchesCurrentAcademicYear(s.academicYear, item.currentAcademicYear));
  const programmeInCell = cellSlotsNow.filter((s) => isProgramme(s as { programme?: unknown })).length;
  if (item.programme ? programmeInCell < cellSlotsNow.length : programmeInCell > 0) {
    return { ok: false, error: `Conflict: ${day} period ${periodNumber} holds ${item.programme ? "a regular class" : "a Honors / Minor class"} in this section` };
  }
  if (!item.allowSplit) {
    if (cellSlotsNow.length > 0) {
      return { ok: false, error: `Conflict: this section already has a subject scheduled on ${day} period ${periodNumber}` };
    }
  } else if (cellSlotsNow.length > 0 && !item.programme) {
    const existingSubjectIdSet = new Set(cellSlotsNow.map((s) => s.subjectId));
    const existingSubjectIds = usableDocIds(existingSubjectIdSet);
    const [incomingSubjectDoc, ...existingSubjectDocs] = await tx.getAll(
      collegeRef.collection("subjects").doc(item.subjectId),
      ...existingSubjectIds.map((id) => collegeRef.collection("subjects").doc(id))
    );
    const involvesNonTeaching = splitCapLifted(
      (incomingSubjectDoc.data() as { type?: string; category?: string } | undefined) ?? {},
      existingSubjectDocs.map((d) => (d.data() as { type?: string; category?: string } | undefined) ?? {}),
    );
    if (!involvesNonTeaching && existingSubjectIdSet.size >= 2 && !existingSubjectIdSet.has(item.subjectId)) {
      return {
        ok: false,
        error: `Period ${periodNumber} on ${day} already has 2 subjects sharing it - a period can only be split between two subjects.`,
      };
    }
  }

  if (item.timingLookup && !item.confirmOverlap) {
    const candidate: TimedCell = { day, periodNumber, courseId: item.courseId, year: Number(item.year) };
    const others = facultyLive.filter((s) => s.sectionId !== item.sectionId && !isOverlaySlot(s as { kind?: string }));
    const clash = findOverlap(candidate, others, item.timingLookup);
    if (clash) {
      return {
        ok: false,
        warning: true,
        code: "FACULTY_OVERLAP",
        error: `${item.facultyName || "This faculty"} is already scheduled in another section at ${describeCell(clash, item.timingLookup)} (overlaps ${describeCell(candidate, item.timingLookup)}). Save anyway?`,
      };
    }
  }

  return null;
}

function buildSlotDoc(item: PinSlotInput, now: Date): Record<string, unknown> {
  const data: Record<string, unknown> = {
    collegeId: item.collegeId,
    department: item.department,
    assignmentId: item.assignmentId,
    facultyId: item.facultyId,
    facultyName: item.facultyName,
    courseId: item.courseId,
    year: item.year,
    sectionId: item.sectionId,
    subjectId: item.subjectId,
    subjectName: item.subjectName,
    day: item.day,
    periodNumber: Number(item.periodNumber),
    classroom: item.classroom ?? null,
    ...(item.labBatch ? { labBatch: item.labBatch } : {}),
    ...(item.labId ? { labId: item.labId } : {}),
    source: "MANUAL",
    isPinned: true,
    semester: item.semester,
    academicYear: item.currentAcademicYear,
    createdAt: now,
    updatedAt: now,
  };
  return item.stamp ? item.stamp(data) : data;
}

async function pinSlotWithChecksUnwrapped(input: PinSlotInput): Promise<PinSlotOutcome> {
  const { db, collegeId, day, sectionId, facultyId } = input;
  const collegeRef = db.collection("colleges").doc(collegeId);
  const slotsCol = collegeRef.collection("timetableSlots");
  const ref = slotsCol.doc();
  const guards = [sectionGuard(db, collegeId, sectionId), facultyGuard(db, collegeId, facultyId)];
  const periodNumber = Number(input.periodNumber);
  const now = input.now ?? new Date();

  return db.runTransaction(async (tx): Promise<PinSlotOutcome> => {
    await lockGuards(tx, guards);

    const [assignmentSnap, facultySnap, cellSnap] = await Promise.all([
      tx.get(collegeRef.collection("teachingAssignments").doc(input.assignmentId)),
      tx.get(slotsCol.where("facultyId", "==", facultyId)),
      tx.get(slotsCol.where("sectionId", "==", sectionId).where("day", "==", day).where("periodNumber", "==", periodNumber)),
    ]);

    const facultyLive = facultySnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as object) }) as StoredSlot & { id: string })
      .filter((s) => input.isLiveSlot(s));

    const problem = await validateCellAndOverlap(tx, collegeRef, input, assignmentSnap, facultyLive, cellSnap);
    if (problem) return problem;

    tx.set(ref, buildSlotDoc(input, now));
    bumpGuards(tx, guards, input.writer);
    return { ok: true, id: ref.id };
  });
}

/**
 * Atomically pins an Open Elective batch across every participating section in ONE transaction
 * (all-or-nothing under every affected section and faculty guard).
 */
async function pinSlotsBatchWithChecksUnwrapped(items: PinSlotInput[]): Promise<PinSlotsBatchOutcome> {
  if (items.length === 0) return { ok: true, ids: [] };
  if (items.length === 1) {
    const single = await pinSlotWithChecksUnwrapped(items[0]);
    return single.ok ? { ok: true, ids: [single.id] } : single;
  }

  const { db, collegeId, writer } = items[0];
  const collegeRef = db.collection("colleges").doc(collegeId);
  const slotsCol = collegeRef.collection("timetableSlots");
  const now = items[0].now ?? new Date();
  const uniqueFacultyIds = Array.from(new Set(items.map((i) => i.facultyId)));
  const guards = [
    ...Array.from(new Set(items.map((i) => i.sectionId))).map((sId) => sectionGuard(db, collegeId, sId)),
    ...uniqueFacultyIds.map((fId) => facultyGuard(db, collegeId, fId)),
  ];

  return db.runTransaction(async (tx): Promise<PinSlotsBatchOutcome> => {
    await lockGuards(tx, guards);

    const [facultySnaps, itemSnaps] = await Promise.all([
      Promise.all(uniqueFacultyIds.map((fId) => tx.get(slotsCol.where("facultyId", "==", fId)))),
      Promise.all(items.map((item) => Promise.all([
        tx.get(collegeRef.collection("teachingAssignments").doc(item.assignmentId)),
        tx.get(slotsCol.where("sectionId", "==", item.sectionId).where("day", "==", item.day).where("periodNumber", "==", Number(item.periodNumber))),
      ]))),
    ]);

    const facultyLiveById = new Map<string, (StoredSlot & { id: string })[]>();
    uniqueFacultyIds.forEach((fId, idx) => {
      facultyLiveById.set(
        fId,
        facultySnaps[idx].docs
          .map((d) => ({ id: d.id, ...(d.data() as object) }) as StoredSlot & { id: string })
          .filter((s) => items[0].isLiveSlot(s)),
      );
    });

    const placedSections = new Set(items.map((i) => i.sectionId));
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const [assignmentSnap, cellSnap] = itemSnaps[idx];
      const otherLive = (facultyLiveById.get(item.facultyId) ?? []).filter((s) => !placedSections.has(s.sectionId));
      const problem = await validateCellAndOverlap(tx, collegeRef, item, assignmentSnap, otherLive, cellSnap);
      if (problem) {
        return {
          ...problem,
          error: idx > 0 && item.sectionId !== items[0].sectionId ? `${item.department}: ${problem.error}` : problem.error,
        };
      }
    }

    const refs = items.map(() => slotsCol.doc());
    items.forEach((item, idx) => tx.set(refs[idx], buildSlotDoc(item, now)));
    bumpGuards(tx, guards, writer);
    return { ok: true, ids: refs.map((r) => r.id) };
  });
}

/** Places multiple slots atomically in one transaction and expires cached faculty slot lists once saved. */
export async function pinSlotsBatchWithChecks(items: PinSlotInput[]): Promise<PinSlotsBatchOutcome> {
  const out = await pinSlotsBatchWithChecksUnwrapped(items);
  if (out.ok && items.length > 0) {
    expireFacultySlots(items[0].collegeId);
    const { syncCrtSlots } = await import("@/lib/crt/server");
    await Promise.all(
      Array.from(new Set(items.map((i) => i.sectionId))).map((sId) =>
        syncCrtSlots(items[0].db, items[0].collegeId, sId, { uid: items[0].writer }).catch(() => undefined)
      ),
    );
  }
  return out;
}

/** Places a slot for a faculty member: their cached slot list (lib/timetable/facultySlots.ts) is expired once it has saved. */
export async function pinSlotWithChecks(...args: Parameters<typeof pinSlotWithChecksUnwrapped>): Promise<Awaited<ReturnType<typeof pinSlotWithChecksUnwrapped>>> {
  const out = await pinSlotWithChecksUnwrapped(...args);
  if (out.ok) {
    expireFacultySlots(args[0].collegeId);
    const { syncCrtSlots } = await import("@/lib/crt/server");
    await syncCrtSlots(args[0].db, args[0].collegeId, args[0].sectionId, { uid: args[0].writer }).catch(() => undefined);
  }
  return out;
}
