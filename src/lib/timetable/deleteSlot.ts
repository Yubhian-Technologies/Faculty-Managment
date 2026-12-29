import type { Firestore } from "firebase-admin/firestore";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { bumpGuards, lockGuards, sectionGuard } from "@/lib/timetable/guards";
import { loadCompletedSemesterLockError } from "@/lib/teaching/assignmentSemester";
import { hasOpenDraftToday, OPEN_DRAFT_DELETE_MESSAGE } from "@/lib/studentAttendance/openDraft";
import { istDateKey } from "@/lib/attendance/istTime";
import { lastDateOf } from "@/lib/classAdjustments/rules";
import type { ClassAdjustment, PeriodSubstitution } from "@/types";

const LIVE_LEAVE_STATUSES = [
  "PENDING_ACCEPTANCE",
  "PENDING_HOD",
  "PENDING_PRINCIPAL",
  "PENDING_VICE_PRINCIPAL",
  "PENDING_MANAGEMENT",
  "APPROVED",
] as const;

export type DeleteSlotOutcome =
  | { ok: true; deletedSectionIds: string[] }
  | { ok: false; status: number; error: string };

interface SlotLike {
  assignmentId?: string;
  sectionId?: string;
  periodNumber?: number;
  day?: string;
  courseId?: string;
  year?: number;
  semester?: number | null;
  academicYear?: string;
  facultyId?: string;
  electiveGroupId?: string;
  electiveBatch?: string;
}

/**
 * Checks whether any of `slotIds` is actively referenced by an upcoming leave substitution,
 * staff adjustment, or class adjustment for `date >= todayIST`.
 */
async function activeSlotCoverReason(
  db: Firestore,
  collegeId: string,
  slotDocs: { id: string; data: SlotLike }[],
  today: string,
): Promise<string | null> {
  const slotIds = slotDocs.map((s) => s.id);
  const slotSet = new Set(slotIds);
  const covers = (subs: PeriodSubstitution[] | undefined) =>
    (subs ?? []).some((s) => slotSet.has(s.timetableSlotId) && s.date >= today);

  const college = db.collection("colleges").doc(collegeId);
  const floor = new Date(`${today}T00:00:00Z`);
  floor.setUTCDate(floor.getUTCDate() - 1);

  const leaveSnaps = await Promise.all(
    LIVE_LEAVE_STATUSES.map(async (status) => {
      const q = college.collection("leaveRequests").where("status", "==", status);
      try {
        return await q.where("toDate", ">=", floor).get();
      } catch (err) {
        if ((err as { code?: number }).code === 9) return q.get();
        throw err;
      }
    }),
  );
  if (leaveSnaps.some((s) => s.docs.some((d) => covers((d.data() as { periodSubstitutions?: PeriodSubstitution[] }).periodSubstitutions)))) {
    return "Cannot delete this period while an active leave substitution points to it. Cancel or update the leave coverage first.";
  }

  const staffSnap = await college.collection("staffAdjustments").where("status", "==", "ACTIVE").get();
  if (staffSnap.docs.some((d) => covers((d.data() as { periodSubstitutions?: PeriodSubstitution[] }).periodSubstitutions))) {
    return "Cannot delete this period while an active staff adjustment points to it.";
  }

  const facultyIds = Array.from(new Set(slotDocs.map((s) => s.data.facultyId).filter((v): v is string => !!v)));
  const assignmentIds = new Set(slotDocs.map((s) => s.data.assignmentId).filter((v): v is string => !!v));
  for (let i = 0; i < facultyIds.length; i += 30) {
    const adjSnap = await college
      .collection("classAdjustments")
      .where("facultyIds", "array-contains-any", facultyIds.slice(i, i + 30))
      .get();
    const hit = adjSnap.docs.some((d) => {
      const a = d.data() as ClassAdjustment;
      if ((a.status !== "PENDING" && a.status !== "ACCEPTED") || lastDateOf(a) < today) return false;
      return (a.legs ?? []).some((l) => {
        const leg = l as { timetableSlotId?: string; fromAssignmentId?: string; toAssignmentId?: string; periodNumber?: number };
        if (leg.timetableSlotId && slotSet.has(leg.timetableSlotId)) return true;
        return slotDocs.some(
          (s) => s.data.periodNumber === leg.periodNumber
            && ((leg.fromAssignmentId && assignmentIds.has(leg.fromAssignmentId)) || (leg.toAssignmentId && assignmentIds.has(leg.toAssignmentId))),
        );
      });
    });
    if (hit) {
      return "Cannot delete this period while an active class adjustment points to it.";
    }
  }

  return null;
}

/**
 * Deletes a timetable slot (and all sibling slots of an Open Elective batch) atomically in one
 * transaction after enforcing completed-semester freezes, active leave/adjustment references,
 * and open attendance draft protections.
 */
export async function deleteTimetableSlotAtomically(
  db: Firestore,
  collegeId: string,
  primaryId: string,
  siblingIds: string[],
  writer: string,
  now: Date = new Date(),
): Promise<DeleteSlotOutcome> {
  const college = db.collection("colleges").doc(collegeId);
  const allIds = Array.from(new Set([primaryId, ...siblingIds]));
  const snaps = await db.getAll(...allIds.map((id) => college.collection("timetableSlots").doc(id)));
  const existing = snaps.filter((s) => s.exists).map((s) => ({ id: s.id, data: s.data() as SlotLike }));
  if (existing.length === 0) return { ok: false, status: 404, error: "Record not found. It may have been deleted." };

  const primary = existing.find((s) => s.id === primaryId) ?? existing[0];
  const lockError = await loadCompletedSemesterLockError(db, collegeId, {
    courseId: primary.data.courseId,
    year: primary.data.year ?? null,
    timetableSemester: primary.data.semester ?? null,
    semester: primary.data.semester ?? null,
    academicYear: primary.data.academicYear ?? null,
  }, now);
  if (lockError) return { ok: false, status: 409, error: lockError };

  for (const s of existing) {
    if (s.data.assignmentId && await hasOpenDraftToday(db, collegeId, s.data.assignmentId, s.data.periodNumber)) {
      return { ok: false, status: 409, error: OPEN_DRAFT_DELETE_MESSAGE };
    }
  }

  const today = istDateKey(now);
  const coverReason = await activeSlotCoverReason(db, collegeId, existing, today);
  if (coverReason) return { ok: false, status: 409, error: coverReason };

  const sectionIds = Array.from(new Set(existing.map((s) => s.data.sectionId).filter((v): v is string => !!v)));
  const guards = sectionIds.map((sId) => sectionGuard(db, collegeId, sId));

  await db.runTransaction(async (tx) => {
    await lockGuards(tx, guards);
    const liveSnaps = await tx.getAll(...existing.map((s) => college.collection("timetableSlots").doc(s.id)));
    for (const d of liveSnaps) {
      if (d.exists) tx.delete(d.ref);
    }
    bumpGuards(tx, guards, writer);
  });

  expireFacultySlots(collegeId);
  return { ok: true, deletedSectionIds: sectionIds };
}
