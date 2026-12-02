import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { istDateKey } from "@/lib/attendance/istTime";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { hasOpenDraftToday } from "@/lib/studentAttendance/openDraft";
import { bumpGuards, facultyGuard, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import { draftFacultyIds } from "@/lib/timetable/draftAccess";
import { allocationFields, requestAllocations } from "@/lib/teaching/requestAllocations";
import { isFacultyAvailable } from "@/types";
import type { ClassAdjustment, DraftSlot, FacultyAssignmentRequest, PeriodSubstitution, TeachingAssignment } from "@/types";

// "Replace Faculty": the same teaching assignment (same id) is taught by someone else from now on.
//
// Nothing is deleted or re-created, so everything that hangs off the assignment id stays where it is:
//   - the timetable (published slots and the section's draft) - the slots move to the new faculty;
//   - attendance - every session already marked keeps the faculty name it was marked under (that is who took the
//     class); new classes are marked by the new faculty under the same assignment, so reports, the student's view and
//     the semester's history run on without a break;
//   - marks sheets - submitted ones are untouched, unsaved (DRAFT) ones go to the new faculty to carry on.
// The old faculty is kept in `facultyHistory` on the assignment.
//
// Refused (nothing written) while something in flight still names the old faculty: a class open today, an Adjust / Swap
// a Class, or a leave substitute on one of these periods. The checks and ALL the writes run in one transaction under
// the section's and both faculty's guard documents (lib/timetable/guards.ts), like creating an assignment.

export interface ReplaceFacultyInput {
  db: Firestore;
  collegeId: string;
  assignmentId: string;
  newFacultyId: string;
  writer: { uid: string; name: string };
  reason?: string;
  now?: Date;
}

export type ReplaceFacultyOutcome =
  | { ok: true; fromFacultyId: string; fromFacultyName: string; toFacultyName: string; slotCount: number; overlaps: string[]; oldUid: string | null; newUid: string | null }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): ReplaceFacultyOutcome => ({ ok: false, status, error });

export const REPLACE_BLOCKED = {
  openClass: "Attendance is open for this class today and has not been submitted. Ask the faculty to submit it (or have the Dept Office post it) before replacing the faculty.",
  adjustment: "An Adjust / Swap a Class for this subject is still pending or coming up. Cancel it on Work Adjustments, then replace the faculty.",
  substitute: "A leave substitute is set on one of this subject's periods. Change the cover on the leave request, then replace the faculty.",
  needLogin: "This faculty member has no login yet, so the marks sheet already started for this subject cannot be handed over. Create the login first, then replace the faculty.",
} as const;

/** `map` with the entry under `from` moved to `to` (never over an entry `to` already has). Same object when nothing moves. */
export function moveKey<T>(map: Record<string, T> | undefined, from: string, to: string): Record<string, T> | undefined {
  if (!map || !(from in map) || to in map) return map;
  const { [from]: value, ...rest } = map;
  return { ...rest, [to]: value };
}

/** A request's allocations with the one for `assignmentId` given to another faculty. */
export function reassignAllocation(
  r: Pick<FacultyAssignmentRequest, "allocations" | "allocatedFacultyId" | "allocatedFacultyName" | "allocatedBy" | "teachingAssignmentId" | "busyPeriods">,
  assignmentId: string,
  to: { facultyId: string; facultyName: string },
) {
  return requestAllocations(r).map((a) => (a.teachingAssignmentId === assignmentId ? { ...a, facultyId: to.facultyId, facultyName: to.facultyName } : a));
}

/** Draft slots of this assignment given to the new faculty; null when none of them is in this draft. */
export function reassignDraftSlots(slots: DraftSlot[] | undefined, assignmentId: string, to: { facultyId: string; facultyName: string }): DraftSlot[] | null {
  if (!slots || !slots.some((s) => s.assignmentId === assignmentId)) return null;
  return slots.map((s) => (s.assignmentId === assignmentId ? { ...s, facultyId: to.facultyId, facultyName: to.facultyName } : s));
}

const LIVE_LEAVE_STATUSES = ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT", "APPROVED"] as const;

/** Why the replacement has to wait, or null. Read-only; the transaction below re-checks what a race could change. */
export async function replaceBlockedReason(db: Firestore, collegeId: string, assignmentId: string, oldFacultyId: string, slotIds: string[]): Promise<string | null> {
  const college = db.collection("colleges").doc(collegeId);
  const today = istDateKey();

  if (await hasOpenDraftToday(db, collegeId, assignmentId)) return REPLACE_BLOCKED.openClass;

  const adjustments = await college.collection("classAdjustments").where("facultyIds", "array-contains", oldFacultyId).get();
  const adjusted = adjustments.docs.some((d) => {
    const a = d.data() as ClassAdjustment;
    return (a.status === "PENDING" || a.status === "ACCEPTED") && a.date >= today
      && (a.legs ?? []).some((l) => l.fromAssignmentId === assignmentId || l.toAssignmentId === assignmentId);
  });
  if (adjusted) return REPLACE_BLOCKED.adjustment;

  if (slotIds.length === 0) return null;
  const slotSet = new Set(slotIds);
  const covers = (subs: PeriodSubstitution[] | undefined) => (subs ?? []).some((s) => slotSet.has(s.timetableSlotId) && s.date >= today);
  // One day of slack: leave dates are instants whose IST / UTC midnight can sit a day off the calendar date.
  const floor = new Date(`${today}T00:00:00Z`);
  floor.setUTCDate(floor.getUTCDate() - 1);
  const leaveSnaps = await Promise.all(LIVE_LEAVE_STATUSES.map(async (status) => {
    const q = college.collection("leaveRequests").where("status", "==", status);
    try {
      return await q.where("toDate", ">=", floor).get();
    } catch (err) {
      // 9 = FAILED_PRECONDITION: the (status, toDate) index is not deployed - read the status whole.
      if ((err as { code?: number }).code === 9) return q.get();
      throw err;
    }
  }));
  if (leaveSnaps.some((s) => s.docs.some((d) => covers((d.data() as { periodSubstitutions?: PeriodSubstitution[] }).periodSubstitutions)))) return REPLACE_BLOCKED.substitute;
  const staff = await college.collection("staffAdjustments").where("status", "==", "ACTIVE").get();
  if (staff.docs.some((d) => covers((d.data() as { periodSubstitutions?: PeriodSubstitution[] }).periodSubstitutions))) return REPLACE_BLOCKED.substitute;
  return null;
}

export async function replaceAssignmentFaculty(input: ReplaceFacultyInput): Promise<ReplaceFacultyOutcome> {
  const { db, collegeId, assignmentId, newFacultyId, writer } = input;
  const now = input.now ?? new Date();
  const college = db.collection("colleges").doc(collegeId);
  const assignmentRef = college.collection("teachingAssignments").doc(assignmentId);
  const newFacultyRef = college.collection("facultyMembers").doc(newFacultyId);

  const peek = await assignmentRef.get();
  if (!peek.exists) return fail(404, "Teaching assignment not found. It may have been deleted.");
  const before = peek.data() as TeachingAssignment;
  if (!before.sectionId) return fail(400, "Only a section's teaching assignment can have its faculty replaced.");
  if (before.isPast) return fail(409, "This is a record of past teaching. It cannot be changed here.");
  if (before.facultyId === newFacultyId) return fail(400, "Select a different faculty member.");

  // Everything that has to wait for something in flight, before locking anything.
  const slotIds = (await college.collection("timetableSlots").where("assignmentId", "==", assignmentId).get()).docs.map((d) => d.id);
  const blocked = await replaceBlockedReason(db, collegeId, assignmentId, before.facultyId, slotIds);
  if (blocked) return fail(409, blocked);

  const sectionId = before.sectionId;
  const guards = [sectionGuard(db, collegeId, sectionId), facultyGuard(db, collegeId, before.facultyId), facultyGuard(db, collegeId, newFacultyId)];
  const labId = `${sectionId}_${before.subjectId}`;

  return db.runTransaction(async (tx): Promise<ReplaceFacultyOutcome> => {
    await lockGuards(tx, guards);

    // ── reads ──
    const [assignmentSnap, newFacultySnap, oldFacultySnap, sameSubject, slots, drafts, marksSnap, ceaSnap, midSnap, allocSnap, batchSnap, windowSnap, reqByList, reqByFirst] = await Promise.all([
      tx.get(assignmentRef),
      tx.get(newFacultyRef),
      tx.get(college.collection("facultyMembers").doc(before.facultyId)),
      tx.get(college.collection("teachingAssignments").where("sectionId", "==", sectionId).where("subjectId", "==", before.subjectId)),
      tx.get(college.collection("timetableSlots").where("assignmentId", "==", assignmentId)),
      tx.get(college.collection("timetableDrafts").where("sectionId", "==", sectionId)),
      tx.get(college.collection("internalExamMarks").doc(assignmentId)),
      tx.get(college.collection("ceaMarks").where("assignmentId", "==", assignmentId)),
      tx.get(college.collection("midMarksSheets").where("assignmentId", "==", assignmentId)),
      tx.get(college.collection("labAttendanceAllocations").doc(assignmentId)),
      tx.get(college.collection("sectionLabBatchSettings").doc(labId)),
      tx.get(college.collection("sectionLabFacultyWindows").doc(labId)),
      tx.get(college.collection("facultyAssignmentRequests").where("teachingAssignmentIds", "array-contains", assignmentId)),
      tx.get(college.collection("facultyAssignmentRequests").where("teachingAssignmentId", "==", assignmentId)),
    ]);

    if (!assignmentSnap.exists) return fail(404, "Teaching assignment not found. It may have been deleted.");
    const current = assignmentSnap.data() as TeachingAssignment;
    if (current.facultyId !== before.facultyId || current.isPast) return fail(409, "This assignment was changed by someone else. Reload and try again.");
    if (!newFacultySnap.exists) return fail(404, "Faculty record not found. It may have been deleted.");
    const newFaculty = newFacultySnap.data() as { status?: string; userUid?: string; legalName?: string };
    if (!isFacultyAvailable(newFaculty.status)) return fail(409, "This faculty member is not currently available for teaching assignments.");
    const toName = facultyDisplayName(newFaculty);

    // Same rule as creating one: the faculty is not already on this subject for this section and semester.
    const taken = sameSubject.docs.some((d) => {
      const a = d.data() as TeachingAssignment;
      return d.id !== assignmentId && a.facultyId === newFacultyId && !a.isPast && matchesCurrentSemester(a.timetableSemester, current.timetableSemester ?? null);
    });
    if (taken) return fail(409, "This faculty is already assigned to this subject for this section.");

    const oldUid = (oldFacultySnap.data() as { userUid?: string } | undefined)?.userUid ?? null;
    const newUid = newFaculty.userUid ?? null;
    const draftMarks = marksSnap.exists && (marksSnap.data() as { status?: string }).status === "DRAFT";
    if (draftMarks && !newUid) return fail(409, REPLACE_BLOCKED.needLogin);

    // Where the new faculty already has a period on the same day and period number (shown as a heads-up, not a refusal:
    // years have their own period timings, so the same number in two sections can be fine).
    const own = await tx.get(college.collection("timetableSlots").where("facultyId", "==", newFacultyId));
    const placed = new Set(slots.docs.map((d) => { const s = d.data() as { day: string; periodNumber: number }; return `${s.day}_${s.periodNumber}`; }));
    const overlaps = Array.from(new Set(own.docs
      .map((d) => d.data() as { day: string; periodNumber: number; sectionId?: string; sectionName?: string })
      .filter((s) => s.sectionId !== sectionId && placed.has(`${s.day}_${s.periodNumber}`))
      .map((s) => `${s.day} period ${s.periodNumber}`)));

    // ── writes ──
    const stamp = { updatedAt: now };
    const to = { facultyId: newFacultyId, facultyName: toName };
    const history = [...(current.facultyHistory ?? []), {
      facultyId: current.facultyId, facultyName: current.facultyName ?? "", replacedBy: writer.uid, replacedByName: writer.name,
      at: now.toISOString(), ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
    }].slice(-20);
    tx.update(assignmentRef, { facultyId: newFacultyId, facultyName: toName, facultyHistory: history, ...stamp });

    for (const d of slots.docs) tx.update(d.ref, { facultyId: newFacultyId, facultyName: toName, ...stamp });

    for (const d of drafts.docs) {
      const next = reassignDraftSlots((d.data() as { slots?: DraftSlot[] }).slots, assignmentId, to);
      if (next) tx.update(d.ref, { slots: next, facultyIds: draftFacultyIds(next) });
    }

    // Marks not yet submitted carry on with the new faculty; submitted ones stay as they were.
    if (draftMarks && newUid) tx.update(marksSnap.ref, { facultyId: newUid, facultyName: toName, ...stamp });
    for (const d of ceaSnap.docs) if ((d.data() as { status?: string }).status === "DRAFT") tx.update(d.ref, { ...to, ...stamp });
    for (const d of midSnap.docs) if ((d.data() as { status?: string }).status === "DRAFT") tx.update(d.ref, { ...to, ...stamp });

    // A lab: the HOD's / Incharge's attendance allocation, the faculty's batch and teaching dates follow the assignment.
    if (allocSnap.exists) tx.update(allocSnap.ref, { ...to, ...stamp });
    if (batchSnap.exists) {
      const m = (batchSnap.data() as { batchByFaculty?: Record<string, string> }).batchByFaculty;
      const moved = moveKey(m, current.facultyId, newFacultyId);
      if (moved !== m) tx.update(batchSnap.ref, { batchByFaculty: moved, ...stamp });
    }
    if (windowSnap.exists) {
      const w = (windowSnap.data() as { windowByFaculty?: Record<string, unknown> }).windowByFaculty;
      const moved = moveKey(w, current.facultyId, newFacultyId);
      if (moved !== w) tx.update(windowSnap.ref, { windowByFaculty: moved, ...stamp });
    }

    // The faculty-assignment request this assignment was lent through keeps pointing at it, now with the new faculty.
    const requests = new Map([...reqByList.docs, ...reqByFirst.docs].map((d) => [d.id, d]));
    for (const d of requests.values()) {
      tx.update(d.ref, { ...allocationFields(reassignAllocation(d.data() as FacultyAssignmentRequest, assignmentId, to)), ...stamp });
    }

    bumpGuards(tx, guards, writer.uid);
    return { ok: true, fromFacultyId: current.facultyId, fromFacultyName: current.facultyName ?? "", toFacultyName: toName, slotCount: slots.size, overlaps, oldUid, newUid };
  });
}
