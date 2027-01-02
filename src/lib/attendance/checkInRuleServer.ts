import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import { isProgramme, programmeAttendanceId, PROGRAMME_ATTENDANCE } from "@/lib/programmes/rules";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { requireCheckInOn } from "@/lib/attendance/attendancePosting";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { isWorkingDayForRole } from "@/lib/attendance/workingDays";
import { facultyDepartmentOf, getHolidayNameForDate } from "@/lib/leave/holidaysCount";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { getFacultyPeriodsForDate, UNAVAILABLE_MESSAGES, type FacultyPeriodOnDate } from "@/lib/timetable/currentPeriod";
import { getAllocatedPeriodsForDate, loadFacultyAllocations } from "@/lib/studentAttendance/labAllocation";
import { facultyActiveOn, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { periodsHeldBySubstitute } from "@/lib/leave/heldBySubstitute";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { classKey, coveredCounsellingKeys } from "@/lib/studentAttendance/labClash";
import type { CoverSlot } from "@/lib/leave/substituteTeaching";
import { lateMarkDays } from "@/lib/studentAttendance/lateMarkServer";
import { CRT_COLLECTION } from "@/lib/crt/mirror";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { PENDING_PERMISSION_STATUSES, type PermissionRequestStatus } from "@/types/permission";
import type { UserRole } from "@/types";
import { classesAtCheckOut, markRefusal, presenceOf, type DayClass, type DayPresence, type MarkMode } from "./checkInRule";

// Server side of "Check-in for classes" (pure rules + the full description: checkInRule.ts).
export { requireCheckInOn };

const LIVE_PERMISSION: PermissionRequestStatus[] = [...PENDING_PERMISSION_STATUSES, "APPROVED"];
const TEACHING_ROLES = new Set(["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL"]);
const middayOf = (dateISO: string) => new Date(`${dateISO}T12:00:00+05:30`);

export async function dayPresence(db: Firestore, collegeId: string, uid: string, dateISO: string): Promise<DayPresence> {
  const snap = await db.collection("colleges").doc(collegeId).collection("attendanceRecords").doc(`${uid}_${dateISO}`).get();
  return presenceOf(snap.data() as { checkIn?: unknown; checkOut?: unknown; status?: unknown } | undefined);
}

/** The person can't check in that day: a holiday for their department, or a Sunday that isn't a working day for their role. */
async function checkInNotNeeded(db: Firestore, collegeId: string, uid: string, role: string, dateISO: string): Promise<boolean> {
  const day = middayOf(dateISO);
  if (isSunday(day) && !(await isWorkingDayForRole(db, collegeId, day, role as UserRole))) return true;
  const dept = await facultyDepartmentOf(db, collegeId, uid);
  return !!(await getHolidayNameForDate(db, collegeId, day, dept));
}

export type MarkGate = { ok: true } | { ok: false; code: "CHECK_IN_REQUIRED" | "ON_LEAVE" | "CHECKED_OUT"; message: string };

/**
 * The write gate for marking a class (open / save / submit, live, offline sync or Late Marking). Off for the
 * college = always ok. `period` = the class's start (live marking after check-out is judged by it).
 */
export async function checkMarkGate(
  db: Firestore, collegeId: string, who: { uid: string; role: string },
  dateISO: string, mode: MarkMode, period?: { startTime: string } | null, now: Date = new Date(),
): Promise<MarkGate> {
  if (!(await requireCheckInOn(db, collegeId))) return { ok: true };
  const presence = await dayPresence(db, collegeId, who.uid, dateISO);
  const isToday = dateISO === istDateKey(now);
  let notNeeded = false;
  let fullLeave = false;
  if (!presence.present) {
    [notNeeded, fullLeave] = await Promise.all([
      checkInNotNeeded(db, collegeId, who.uid, who.role, dateISO),
      approvedLeavePartOn(db, collegeId, who.uid, middayOf(dateISO)).then((p) => p === "FULL"),
    ]);
  }
  const refusal = markRefusal({ mode, isToday, presence, checkInNotNeeded: notNeeded, fullLeave, period });
  return refusal ? { ok: false, ...refusal } : { ok: true };
}

/** The gate as the Mark Attendance page shows it (a banner), for today. */
export async function todayMarkState(db: Firestore, collegeId: string, who: { uid: string; role: string }, now: Date = new Date()) {
  if (!(await requireCheckInOn(db, collegeId))) return { required: false as const };
  const gate = await checkMarkGate(db, collegeId, who, istDateKey(now), "LIVE", null, now);
  const presence = await dayPresence(db, collegeId, who.uid, istDateKey(now));
  return {
    required: true as const,
    checkedIn: presence.present,
    checkOut: presence.checkOut,
    ...(gate.ok ? {} : { blocked: gate.message, code: gate.code }),
  };
}

export type DayPeriod = FacultyPeriodOnDate & { allocated: boolean };

/**
 * A faculty member's classes on a day exactly as Mark Attendance lists them: their timetable (with adjustments and
 * substitutes), a lab only on the faculty's own lab dates, plus labs an HOD / Incharge allocated to them that day.
 * Shared by today-periods and the check-out rule so the two never disagree.
 */
export async function facultyDayPeriods(
  db: Firestore, collegeId: string, facultyMemberId: string, date: string,
  opts: { isToday: boolean; allocations?: Awaited<ReturnType<typeof loadFacultyAllocations>>; includeOverlays?: boolean },
): Promise<DayPeriod[]> {
  const allocations = opts.allocations ?? await loadFacultyAllocations(db, collegeId, facultyMemberId);
  const [ownSlots, allocatedSlots] = await Promise.all([
    // A past date is only ever the allocated lab periods, never the day's ordinary classes.
    opts.isToday ? getFacultyPeriodsForDate(db, collegeId, facultyMemberId, date, undefined, { lenient: true, ...(opts.includeOverlays ? { includeOverlays: true } : {}) }) : Promise.resolve([]),
    getAllocatedPeriodsForDate(db, collegeId, facultyMemberId, allocations, date),
  ]);
  const allocatedKeys = new Set(allocatedSlots.map((a) => `${a.slot.assignmentId}_${a.slot.periodNumber}`));
  // A lab's faculty teach it on their own dates (set by the section's faculty incharge): outside them the period is
  // not theirs to take - unless an HOD/Incharge allocated it to them. An allocated period comes from the allocation
  // (its own resolved times); the faculty's own copy of it is not listed twice.
  const labWindows = await loadLabWindows(db, collegeId, ownSlots.map((s) => ({ sectionId: s.slot.sectionId, subjectId: s.slot.subjectId })));
  const toMinutes = (hhmm: string) => {
    if (!hhmm) return Number.MAX_SAFE_INTEGER;
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  return [
    ...ownSlots
      // A period of ANOTHER semester's timetable (the section moved on to its next semester, the old slots are still
      // stored) is not a class today: left out, so it is neither listed as "Upcoming / Not available" on Mark Attendance
      // nor asked at check-out. A setup problem (no college timings / period not in them) is still listed with its message.
      .filter((o) => o.unavailableReason !== "OTHER_SEMESTER")
      .filter((o) => !allocatedKeys.has(`${o.slot.assignmentId}_${o.slot.periodNumber}`)
        && (!!o.adjustedFrom || !!(o.slot as CoverSlot).handedOverFrom || facultyActiveOn(labWindows, o.slot.sectionId, o.slot.subjectId, o.slot.facultyId, date)))
      .map((p) => ({ ...p, allocated: false })),
    ...allocatedSlots.map((p) => ({ ...p, allocated: true })),
  ].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
}

export interface CheckOutClasses {
  toMark: ReturnType<typeof classesAtCheckOut>["toMark"];
  notAsked: ReturnType<typeof classesAtCheckOut>["notAsked"];
}

/** At check-out: today's classes still to be marked (rule on, a teaching role). `earlySlotIds` = classes the early rule handles. */
export async function checkOutClasses(
  db: Firestore, collegeId: string, who: { uid: string; role: string }, earlySlotIds: Set<string>, at: Date = new Date(),
): Promise<CheckOutClasses | null> {
  if (!TEACHING_ROLES.has(who.role) || !(await requireCheckInOn(db, collegeId))) return null;
  const facultyId = await resolveFacultyMemberId(db, collegeId, who.uid);
  if (!facultyId) return null;
  const today = istDateKey(at);
  const college = db.collection("colleges").doc(collegeId);
  const day = await facultyDayPeriods(db, collegeId, facultyId, today, { isToday: true });
  // A class a leave substitute holds is not asked for at check-out (nor could they post it).
  const held = await periodsHeldBySubstitute(db, collegeId, facultyId, today, day.map((p) => p.slot));
  const periods = day.filter((p) => !held.has(p.slot.id));
  if (periods.length === 0) return { toMark: [], notAsked: [] };

  const sessionIds = periods.map((p) => `${p.slot.assignmentId}_${today}_${p.slot.periodNumber}`);
  const sectionIds = [...new Set(periods.map((p) => p.slot.sectionId).filter(Boolean))];
  const [sessions, sectionSnaps, presence, leavePart, permSnap, days, labModes, pending] = await Promise.all([
    db.getAll(...periods.map((p, i) => {
      const s = p.slot as { programme?: string; electiveGroupId?: string; academicYear?: string; semester?: number };
      if (isProgramme(s)) return college.collection(PROGRAMME_ATTENDANCE).doc(programmeAttendanceId(s.electiveGroupId!, s.academicYear!, s.semester!, today, p.slot.periodNumber, (s as { electiveBatch?: string }).electiveBatch));
      return college.collection(isOverlaySlot(p.slot) ? CRT_COLLECTION : "studentAttendance").doc(sessionIds[i]);
    })),
    sectionIds.length ? db.getAll(...sectionIds.map((id) => college.collection("sections").doc(id))) : Promise.resolve([]),
    dayPresence(db, collegeId, who.uid, today),
    approvedLeavePartOn(db, collegeId, who.uid, at),
    college.collection("permissionRequests").where("uid", "==", who.uid).get(),
    lateMarkDays(db, collegeId),
    loadLabBatchModes(db, collegeId, periods.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
    loadPendingSent(db, collegeId, facultyId, today),
  ]);
  const sectionName = new Map(sectionSnaps.map((s) => [s.id, String((s.data() as { name?: string } | undefined)?.name ?? "")]));

  // The same lab shared by several faculty for the whole section - or for the SAME lab batch (e.g. "Labs in the Same
  // Period" gives one batch to a lab two faculty teach) - is one class: whoever opened it first marks it
  // (api/college/student-attendance POST refuses the second) - so a colleague's SUBMITTED copy counts as done.
  const counsellingCover = coveredCounsellingKeys(periods);
  const sharedDone = async (p: DayPeriod): Promise<boolean> => {
    if (!p.slot.sectionId || counsellingCover.has(classKey(p.slot))) return false;
    const batch = effectiveLabBatch(p.slot.labBatch, labModes, p.slot.sectionId, p.slot.subjectId, p.slot.facultyId, p.slot.batchPinned, p.slot) ?? "";
    const q = await college.collection("studentAttendance")
      .where("sectionId", "==", p.slot.sectionId).where("date", "==", today).where("periodNumber", "==", p.slot.periodNumber)
      .select("assignmentId", "subjectId", "labBatch", "status").limit(10).get();
    return q.docs.some((d) => d.get("assignmentId") !== p.slot.assignmentId && d.get("subjectId") === p.slot.subjectId
      && String(d.get("labBatch") ?? "") === batch && d.get("status") === "SUBMITTED");
  };

  const classes: DayClass[] = await Promise.all(periods.map(async (p, i) => {
    const s = sessions[i].exists ? (sessions[i].data() as { status?: string }) : null;
    // Asked of a colleague and not answered: they can't open it, so check-out does not wait on it.
    const waiting = pendingSentFor(pending, p.slot.periodNumber, { assignmentIds: [p.slot.assignmentId] });
    // A draft of their own (opened before seeing the colleague had marked it) doesn't stop the colleague's copy counting.
    const done = s?.status === "SUBMITTED" || (!p.unavailableReason && !p.postingClosed && await sharedDone(p));
    return {
      slotId: p.slot.id, assignmentId: p.slot.assignmentId, periodNumber: p.slot.periodNumber,
      startTime: p.startTime, endTime: p.endTime, closeTime: p.closeTime,
      subjectName: p.slot.subjectName ?? "", sectionId: p.slot.sectionId ?? "", sectionName: sectionName.get(p.slot.sectionId) ?? "",
      department: p.slot.department ?? "", allocated: p.allocated,
      closedReason: p.postingClosed ?? (waiting ? pendingSentMessage(waiting) : p.unavailableReason && !p.allocated ? UNAVAILABLE_MESSAGES[p.unavailableReason] : null),
      done, draft: !!s && !done,
    };
  }));
  const permissions = permSnap.docs
    .map((d) => d.data() as { date?: string; status?: PermissionRequestStatus; fromTime?: string; toTime?: string })
    .filter((p) => p.date === today && !!p.status && LIVE_PERMISSION.includes(p.status) && !!p.fromTime && !!p.toTime)
    .map((p) => ({ fromTime: p.fromTime!, toTime: p.toTime! }));
  return classesAtCheckOut(classes, { now: istTimeHHMM(at), checkIn: presence.checkIn, leavePart, permissions, earlySlotIds, lateMarkDays: days });
}
