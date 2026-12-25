import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { notify } from "@/lib/notify";
import { bumpGuards, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import { allocationFields, requestAllocations } from "@/lib/teaching/requestAllocations";
import { getInChunks } from "@/lib/firestore/inQuery";
import type { FacultyAssignmentRequest } from "@/types";

// Records that hang off a teaching assignment's id. Deleting an assignment that has any of them strands them
// (reports, the student's own view and the semester's history can no longer reach them), so bulk removal
// (timetable/reset) refuses such assignments - nothing that was taught is ever deleted. An opened but empty
// marks sheet is not history; an attendance period that was opened is.
export interface AssignmentHistory { attendance: boolean; marks: boolean }

export const ASSIGNMENT_HAS_HISTORY_MESSAGE =
  "Cannot delete this assignment because attendance or marks have already been recorded.";

export class AssignmentHasHistoryError extends Error {
  readonly status = 409;
  readonly history: AssignmentHistory;

  constructor(history: AssignmentHistory, message = ASSIGNMENT_HAS_HISTORY_MESSAGE) {
    super(message);
    this.name = "AssignmentHasHistoryError";
    this.history = history;
  }
}

function isMarksEntered(d: { data(): unknown }): boolean {
  const x = d.data() as { enteredCount?: number; completeCount?: number; status?: string };
  return (x.enteredCount ?? 0) > 0 || (x.completeCount ?? 0) > 0 || (!!x.status && x.status !== "DRAFT");
}

export async function findAssignmentHistory(db: Firestore, collegeId: string, assignmentIds: string[]): Promise<AssignmentHistory> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  if (assignmentIds.length === 0) return { attendance: false, marks: false };
  const [attendance, internal, cea, mid] = await Promise.all([
    getInChunks(assignmentIds, (chunk) => collegeRef.collection("studentAttendance").where("assignmentId", "in", chunk).limit(1)),
    // A marks batch's doc id IS the assignment id.
    db.getAll(...assignmentIds.map((id) => collegeRef.collection("internalExamMarks").doc(id))),
    getInChunks(assignmentIds, (chunk) => collegeRef.collection("ceaMarks").where("assignmentId", "in", chunk)),
    getInChunks(assignmentIds, (chunk) => collegeRef.collection("midMarksSheets").where("assignmentId", "in", chunk)),
  ]);
  return {
    attendance: attendance.length > 0,
    marks: internal.some((d) => d.exists && isMarksEntered(d)) || cea.some(isMarksEntered) || mid.some(isMarksEntered),
  };
}

export function assignmentHistoryMessage(h: AssignmentHistory): string | null {
  if (!h.attendance && !h.marks) return null;
  const what = [h.attendance && "attendance records", h.marks && "marks"].filter(Boolean).join(" and ");
  return `Unable to clear this timetable. Its teaching assignments have ${what}, which are kept as the semester's history. Once the semester ends, the next semester's timetable starts fresh on its own.`;
}

// Removing a teaching assignment removes its timetable slots with it. Both
// deletes route handlers (DELETE /teaching-assignments?id= and
// DELETE /teaching-assignments/[id]) did this as "read the slots, then batch
// delete" - a slot pinned to the assignment between the read and the commit
// (timetable-slots POST) was left behind pointing at an assignment that no
// longer exists. Done in one transaction under the section's guard document
// (lib/timetable/guards.ts) it serialises with slot creation in that section
// instead. Both routes now share this one implementation.

export interface DeletedAssignment {
  id: string;
  data: Record<string, unknown>;
  slotCount: number;
}

/** Deletes the assignment and its slots atomically. Returns null when it does not exist (already gone). */
async function deleteAssignmentWithSlotsUnwrapped(
  db: Firestore,
  collegeId: string,
  assignmentId: string,
  writer: string
): Promise<DeletedAssignment | null> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const ref = collegeRef.collection("teachingAssignments").doc(assignmentId);

  // The section is only known from the document itself.
  const peek = await ref.get();
  if (!peek.exists) return null;
  const sectionId = (peek.data() as { sectionId?: string }).sectionId;
  const guards = sectionId ? [sectionGuard(db, collegeId, sectionId)] : [];

  const removed = await db.runTransaction(async (tx) => {
    await lockGuards(tx, guards);
    const [snap, slots, attSnap, internalSnap, ceaSnap, midSnap] = await Promise.all([
      tx.get(ref),
      tx.get(collegeRef.collection("timetableSlots").where("assignmentId", "==", assignmentId)),
      tx.get(collegeRef.collection("studentAttendance").where("assignmentId", "==", assignmentId).limit(1)),
      tx.get(collegeRef.collection("internalExamMarks").doc(assignmentId)),
      tx.get(collegeRef.collection("ceaMarks").where("assignmentId", "==", assignmentId)),
      tx.get(collegeRef.collection("midMarksSheets").where("assignmentId", "==", assignmentId)),
    ]);
    if (!snap.exists) return null;
    const history: AssignmentHistory = {
      attendance: attSnap.docs.length > 0,
      marks:
        (internalSnap.exists && isMarksEntered(internalSnap))
        || ceaSnap.docs.some(isMarksEntered)
        || midSnap.docs.some(isMarksEntered),
    };
    if (history.attendance || history.marks) {
      throw new AssignmentHasHistoryError(history);
    }
    for (const d of slots.docs) tx.delete(d.ref);
    tx.delete(ref);
    bumpGuards(tx, guards, writer);
    return { id: assignmentId, data: (snap.data() ?? {}) as Record<string, unknown>, slotCount: slots.docs.length };
  });
  if (removed) await reopenAllocatedRequests(db, collegeId, assignmentId);
  return removed;
}

// A faculty-assignment request that was allocated to this assignment would
// otherwise stay "Allocated" pointing at nothing: the requester sees no subject
// to place, and the lender can't allocate again (only PENDING requests can be
// acted on). Sent back to PENDING so it shows up in the lender's queue again.
// Best-effort and outside the transaction above - the delete must never fail
// because of it, and a request left stale can be fixed by scripts/repair-orphaned-assignment-requests.mjs.
async function reopenAllocatedRequests(db: Firestore, collegeId: string, assignmentId: string): Promise<void> {
  try {
    const collegeRef = db.collection("colleges").doc(collegeId);
    const requests = collegeRef.collection("facultyAssignmentRequests");
    // A request may hold several allocated faculty (teachingAssignmentIds), or be
    // an older single-faculty one (teachingAssignmentId only) - find both.
    const [byList, byFirst] = await Promise.all([
      requests.where("teachingAssignmentIds", "array-contains", assignmentId).get(),
      requests.where("teachingAssignmentId", "==", assignmentId).get(),
    ]);
    const docs = new Map([...byList.docs, ...byFirst.docs].map((d) => [d.id, d]));
    for (const d of docs.values()) {
      const r = d.data() as FacultyAssignmentRequest;
      if (r.status !== "ALLOCATED") continue;
      const remaining = requestAllocations(r).filter((a) => a.teachingAssignmentId !== assignmentId);
      // Other faculty are still allocated: only this one leaves the request.
      if (remaining.length > 0) {
        await d.ref.update({ ...allocationFields(remaining), updatedAt: new Date() });
        continue;
      }
      await d.ref.update({
        status: "PENDING",
        allocations: FieldValue.delete(),
        allocatedFacultyIds: FieldValue.delete(),
        teachingAssignmentIds: FieldValue.delete(),
        allocatedFacultyId: FieldValue.delete(),
        allocatedFacultyName: FieldValue.delete(),
        allocatedBy: FieldValue.delete(),
        teachingAssignmentId: FieldValue.delete(),
        busyPeriods: FieldValue.delete(),
        busyClosed: FieldValue.delete(),
        busyClosedAt: FieldValue.delete(),
        updatedAt: new Date(),
      });
      if (!r.targetDepartmentId) continue;
      const deptSnap = await collegeRef.collection("departments").doc(r.targetDepartmentId).get();
      const hodUid = (deptSnap.data() as { hodUid?: string } | undefined)?.hodUid;
      if (hodUid) {
        await notify(
          db, collegeId, hodUid, "FACULTY_ASSIGNMENT_REQUESTED",
          "Faculty allocation request reopened",
          `The assignment for ${r.subjectName} (Section ${r.sectionName}) was removed, so ${r.requestedByName ?? "the requester"}'s request to ${r.targetDepartmentName} is pending again`,
          "/hod/assignment-requests",
        );
      }
    }
  } catch (err) {
    console.error("[deleteAssignmentWithSlots] could not reopen the linked assignment request", err);
  }
}

/** Moves / removes timetable slots of faculty: their cached slot lists (lib/timetable/facultySlots.ts) are expired once it has saved. */
export async function deleteAssignmentWithSlots(...args: Parameters<typeof deleteAssignmentWithSlotsUnwrapped>): Promise<Awaited<ReturnType<typeof deleteAssignmentWithSlotsUnwrapped>>> {
  const out = await deleteAssignmentWithSlotsUnwrapped(...args);
  if (out !== null) expireFacultySlots(args[1]);
  return out;
}
