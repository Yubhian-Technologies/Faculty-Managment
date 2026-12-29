import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import type { Firestore } from "firebase-admin/firestore";
import { matchesCurrentSemester } from "@/lib/college/semester";
import { istDateKey } from "@/lib/attendance/istTime";
import { lastDateOf } from "@/lib/classAdjustments/rules";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { hasOpenDraftToday } from "@/lib/studentAttendance/openDraft";
import { bumpGuards, facultyGuard, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import { draftFacultyIds } from "@/lib/timetable/draftAccess";
import { allocationFields, requestAllocations } from "@/lib/teaching/requestAllocations";
import { loadCompletedSemesterLockError } from "@/lib/teaching/assignmentSemester";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { isFacultyAvailable } from "@/types";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import type { ClassAdjustment, DraftSlot, FacultyAssignmentRequest, PeriodSubstitution, RequestAllocation, StudentAttendanceSession, TeachingAssignment } from "@/types";

// "Replace Faculty": the same teaching assignment (same id) is taught by someone else from now on.
//
// Nothing is deleted or re-created, and EVERYTHING of the assignment is shown under the new faculty from then on:
//   - the timetable (published slots and the section's draft) - the slots move to the new faculty;
//   - attendance - every session already marked moves to the new faculty (moveAssignmentHistory, after the
//     transaction; the first marker is kept on the session as `replacedFaculty`), so Class Work Records, Attendance
//     Completion and reports show the new faculty for the whole assignment. A leave substitute's session stays theirs
//     (only "whose class it was" follows);
//   - marks sheets (internal, CIE, Mid) - every one, submitted or not, goes to the new faculty;
//   - lend requests - a request that lent the OLD faculty no longer holds this assignment (it is not theirs any more;
//     status REPLACED once it holds nothing). Only `via` - the request this replacement happens through (a lender
//     changing their own faculty, or an accepted Replace Faculty request) - keeps / gets it.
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
  /** A temporary move (long leave, lib/leave/longLeaveReplacement.ts): attendance already marked stays with whoever
   *  marked it instead of moving to the new faculty. */
  keepHistory?: boolean;
  /** The request this replacement happens through: `apply` returns the fields to write on it (its allocation for this
   *  assignment already given to the new faculty) or an error message to refuse with (409). Read and written in the
   *  same transaction, so a request can never be accepted twice. */
  via?: { requestId: string; apply: (r: FacultyAssignmentRequest, allocations: RequestAllocation[]) => Record<string, unknown> | string };
}

export type ReplaceFacultyOutcome =
  | {
    ok: true; fromFacultyId: string; fromFacultyName: string; toFacultyName: string; slotCount: number; overlaps: string[];
    oldUid: string | null; newUid: string | null;
    /** Attendance sessions moved to the new faculty; null when that step failed (re-run by the next replacement). */
    movedSessions: number | null;
  }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): ReplaceFacultyOutcome => ({ ok: false, status, error });

export const REPLACE_BLOCKED = {
  openClass: "Attendance is open for this class today and has not been submitted. Ask the faculty to submit it (or have the Dept Office post it) before replacing the faculty.",
  adjustment: "An Adjust / Swap a Class for this subject is still pending or coming up. Cancel it on Work Adjustments, then replace the faculty.",
  substitute: "A leave substitute is set on one of this subject's periods. Change the cover on the leave request, then replace the faculty.",
  needLogin: "This faculty member has no login yet, so the marks already entered for this subject cannot be handed over. Create the login first, then replace the faculty.",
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
    return (a.status === "PENDING" || a.status === "ACCEPTED") && lastDateOf(a) >= today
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

async function replaceAssignmentFacultyUnwrapped(input: ReplaceFacultyInput): Promise<ReplaceFacultyOutcome> {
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
  const completedError = await loadCompletedSemesterLockError(db, collegeId, before, now);
  if (completedError) return fail(409, completedError);
  if (before.facultyId === newFacultyId) return fail(400, "Select a different faculty member.");
  const officeOnly = await officeOnlyBlock(db, collegeId, { facultyId: newFacultyId });
  if (officeOnly) return fail(409, officeOnly);

  // Everything that has to wait for something in flight, before locking anything.
  const slotIds = (await college.collection("timetableSlots").where("assignmentId", "==", assignmentId).get()).docs.map((d) => d.id);
  const blocked = await replaceBlockedReason(db, collegeId, assignmentId, before.facultyId, slotIds);
  if (blocked) return fail(409, blocked);

  const sectionId = before.sectionId;
  const guards = [sectionGuard(db, collegeId, sectionId), facultyGuard(db, collegeId, before.facultyId), facultyGuard(db, collegeId, newFacultyId)];
  const labId = `${sectionId}_${before.subjectId}`;

  const via = input.via;
  const outcome = await db.runTransaction(async (tx): Promise<ReplaceFacultyOutcome> => {
    await lockGuards(tx, guards);

    // ── reads ──
    const today = istDateKey(now);
    const [assignmentSnap, newFacultySnap, oldFacultySnap, sameSubject, slots, drafts, marksSnap, ceaSnap, midSnap, allocSnap, batchSnap, windowSnap, reqByList, reqByFirst, viaSnap, todayAttSnap] = await Promise.all([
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
      via ? tx.get(college.collection("facultyAssignmentRequests").doc(via.requestId)) : Promise.resolve(null),
      tx.get(college.collection("studentAttendance").where("assignmentId", "==", assignmentId).where("date", "==", today)),
    ]);
    if (todayAttSnap.docs.some((d) => d.get("status") === "DRAFT")) {
      return fail(409, REPLACE_BLOCKED.openClass);
    }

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
    // internalExamMarks is keyed by the login uid, so marks can only follow a faculty member who has one.
    if (marksSnap.exists && !newUid) return fail(409, REPLACE_BLOCKED.needLogin);

    // The request this happens through: its allocation for this assignment goes to the new faculty (added when it
    // has none yet - an accepted Replace Faculty request), and `apply` decides what else it records, or refuses.
    let viaFields: Record<string, unknown> | null = null;
    if (via) {
      if (!viaSnap?.exists) return fail(404, "Request not found. It may have been withdrawn or deleted.");
      const r = viaSnap.data() as FacultyAssignmentRequest;
      const existing = requestAllocations(r);
      const next = existing.some((a) => a.teachingAssignmentId === assignmentId)
        ? reassignAllocation(r, assignmentId, { facultyId: newFacultyId, facultyName: toName })
        : [...existing, { facultyId: newFacultyId, facultyName: toName, teachingAssignmentId: assignmentId, busyPeriods: [], allocatedBy: writer.uid }];
      const applied = via.apply(r, next);
      if (typeof applied === "string") return fail(409, applied);
      viaFields = applied;
    }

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
    }];
    tx.update(assignmentRef, { facultyId: newFacultyId, facultyName: toName, facultyHistory: history, ...stamp });

    for (const d of slots.docs) tx.update(d.ref, { facultyId: newFacultyId, facultyName: toName, ...stamp });

    for (const d of drafts.docs) {
      const next = reassignDraftSlots((d.data() as { slots?: DraftSlot[] }).slots, assignmentId, to);
      if (next) tx.update(d.ref, { slots: next, facultyIds: draftFacultyIds(next) });
    }

    // Every marks sheet of the assignment (submitted or not) is the new faculty's from now on.
    if (marksSnap.exists && newUid) tx.update(marksSnap.ref, { facultyId: newUid, facultyName: toName, ...stamp });
    for (const d of ceaSnap.docs) tx.update(d.ref, { ...to, ...stamp });
    for (const d of midSnap.docs) tx.update(d.ref, { ...to, ...stamp });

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

    // A request that lent the old faculty lets go of this assignment (the new faculty isn't theirs); one left with
    // nothing is REPLACED. Only the request this happens through keeps / gets it.
    const requests = new Map([...reqByList.docs, ...reqByFirst.docs].map((d) => [d.id, d]));
    for (const d of requests.values()) {
      if (via && d.id === via.requestId) continue;
      const left = requestAllocations(d.data() as FacultyAssignmentRequest).filter((a) => a.teachingAssignmentId !== assignmentId);
      tx.update(d.ref, { ...allocationFields(left), ...(left.length === 0 ? { status: "REPLACED", replacedAt: now } : {}), ...stamp });
    }
    if (viaSnap && viaFields) tx.update(viaSnap.ref, { ...viaFields, ...stamp });

    bumpGuards(tx, guards, writer.uid);
    return { ok: true, fromFacultyId: current.facultyId, fromFacultyName: current.facultyName ?? "", toFacultyName: toName, slotCount: slots.size, overlaps, oldUid, newUid, movedSessions: 0 };
  });
  if (!outcome.ok) return outcome;

  // Attendance already marked moves after the commit: a semester's sessions can pass one transaction's write limit.
  // Idempotent - anything a failed run left behind is moved by the next replacement of this assignment.
  if (input.keepHistory) return outcome;
  let movedSessions: number | null = null;
  try {
    movedSessions = await moveAssignmentHistory(db, collegeId, assignmentId);
  } catch (err) {
    console.error("[replaceFaculty] moving attendance", assignmentId, err);
  }
  return { ...outcome, movedSessions };
}

/**
 * Every attendance session of the assignment is shown under its CURRENT faculty: a session marked by an earlier
 * faculty moves to them (the first marker kept as `replacedFaculty`); a leave substitute's session stays the
 * substitute's, only "whose class it was" follows. Returns how many sessions changed.
 */
export async function moveAssignmentHistory(db: Firestore, collegeId: string, assignmentId: string): Promise<number> {
  const college = db.collection("colleges").doc(collegeId);
  const a = (await college.collection("teachingAssignments").doc(assignmentId).get()).data() as TeachingAssignment | undefined;
  if (!a?.facultyId) return 0;
  const faculty = (await college.collection("facultyMembers").doc(a.facultyId).get()).data() as { userUid?: string } | undefined;
  // Sessions store the LOGIN uid (student-attendance POST); a faculty member without a login is stored by record id.
  const uid = faculty?.userUid ?? a.facultyId;
  const name = a.facultyName ?? "";

  const sessions = await college.collection("studentAttendance").where("assignmentId", "==", assignmentId).get();
  const batch = new ChunkedBatch(db);
  let moved = 0;
  for (const d of sessions.docs) {
    const s = d.data() as StudentAttendanceSession;
    if (s.substituteForFacultyId) {
      if (s.substituteForFacultyId === a.facultyId) continue;
      batch.update(d.ref, { substituteForFacultyId: a.facultyId, substituteForFacultyName: name });
    } else {
      if (s.facultyId === uid) continue;
      batch.update(d.ref, {
        facultyId: uid, facultyName: name,
        ...(s.replacedFaculty ? {} : { replacedFaculty: { facultyId: s.facultyId ?? "", facultyName: s.facultyName ?? "" } }),
      });
    }
    moved++;
  }
  await batch.commit();
  return moved;
}

/** Moves / removes timetable slots of faculty: their cached slot lists (lib/timetable/facultySlots.ts) are expired once it has saved. */
export async function replaceAssignmentFaculty(...args: Parameters<typeof replaceAssignmentFacultyUnwrapped>): Promise<Awaited<ReturnType<typeof replaceAssignmentFacultyUnwrapped>>> {
  const out = await replaceAssignmentFacultyUnwrapped(...args);
  if ((out as { ok?: boolean }).ok) expireFacultySlots(args[0].collegeId);
  return out;
}
