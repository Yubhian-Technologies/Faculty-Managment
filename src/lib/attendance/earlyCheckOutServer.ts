import { suspendedDayOn } from "@/lib/attendance/suspendedDayServer";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { personEndTime } from "@/lib/functionalUnits/attendanceSettings";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { permissionOn } from "@/lib/attendance/attendancePermissionServer";
import { PENDING_PERMISSION_STATUSES, type PermissionRequestStatus } from "@/types/permission";
import type { ClassAdjustment } from "@/types/classAdjustment";
import { legDateOf } from "@/lib/classAdjustments/rules";
import {
  approvedExit, effectiveEndTime, isEarly, markCoverage, periodsLeft, permittedToLeave,
  type EarlyCheckOutState, type PermissionWindow, type RemainingPeriod,
} from "./earlyCheckOut";

// Roles that may have a timetable of their own (a faculty record with periods). Others only get the reason rule.
const TEACHING_ROLES = new Set(["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL"]);
const LIVE_PERMISSION: PermissionRequestStatus[] = [...PENDING_PERMISSION_STATUSES, "APPROVED"];

/** When the person's last after-college class today ends, if that is still ahead. One read when the college has none. */
async function afterCollegeClassEnd(db: Firestore, collegeId: string, uid: string, today: string, now: string): Promise<string | null> {
  const saved = await db.collection("colleges").doc(collegeId).collection("settings").doc("afterCollegePeriods").get();
  // Period numbers differ from year to year (each continues its own day), so the classes are recognised by being a
  // programme (Honors / Minor) class, not by number; the settings only say whether any list could still be ahead.
  type Lists = Record<string, { endTime: string }[]>;
  const settings = (saved.data() ?? {}) as { periods?: { endTime: string }[]; byYear?: Lists; byCourseYear?: Lists; bySemester?: Lists; byCourseYearSemester?: Lists };
  const lists = [
    settings.periods ?? [], ...Object.values(settings.byYear ?? {}), ...Object.values(settings.byCourseYear ?? {}),
    ...Object.values(settings.bySemester ?? {}), ...Object.values(settings.byCourseYearSemester ?? {}),
  ];
  if (!lists.some((list) => list.some((p) => isEarly(now, p.endTime)))) return null;
  const facultyId = await resolveFacultyMemberId(db, collegeId, uid);
  const ends = periodsLeft(await getFacultyPeriodsForDate(db, collegeId, facultyId, today), now)
    .filter((p) => !!p.slot.programme && !!p.endTime).map((p) => p.endTime as string);
  return ends.sort().at(-1) ?? null;
}

/** Where today's check-out stands for this person: early or not, and (faculty) their classes still left. */
export async function earlyCheckOutState(
  db: Firestore, collegeId: string, uid: string, role: string, at: Date = new Date(),
): Promise<EarlyCheckOutState> {
  const today = istDateKey(at);
  const now = istTimeHHMM(at);
  const [endTime, leavePart, standing] = await Promise.all([
    // The college's End Time; a Functional Unit member: the unit's.
    personEndTime(db, collegeId, uid, today),
    approvedLeavePartOn(db, collegeId, uid, at),
    permissionOn(db, collegeId, uid, today),
  ]);
  let closingTime = effectiveEndTime(endTime, leavePart);
  // An after-college class (Honors / Minor) keeps its faculty's day open until it ends.
  if (!leavePart && TEACHING_ROLES.has(role) && !isEarly(now, closingTime)) {
    closingTime = (await afterCollegeClassEnd(db, collegeId, uid, today, now)) ?? closingTime;
  }
  const none: EarlyCheckOutState = { closingTime, early: false, periods: [], uncovered: [], permissionIds: [], pendingAdjustmentIds: [] };
  if (!isEarly(now, closingTime)) return none;
  // A class-work-suspended day: everyone of the college leaves at any time (listed or not, any timings).
  if (await suspendedDayOn(db, collegeId, today)) return none;
  // Faculty Attendance > Permissions: Check Out From has come - no reason needed (classes left still checked below).
  const permission = standing && permittedToLeave(now, standing.checkOutFrom)
    ? { id: standing.id, checkOutFrom: standing.checkOutFrom!, reason: standing.reason } : null;
  const college = db.collection("colleges").doc(collegeId);
  const [permSnap, record] = await Promise.all([
    college.collection("permissionRequests").where("uid", "==", uid).get(),
    college.collection("attendanceRecords").doc(`${uid}_${today}`).get(),
  ]);
  const todays = permSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as { date?: string; status?: PermissionRequestStatus; fromTime?: string; toTime?: string; reason?: string }) }))
    .filter((p) => p.date === today && !!p.status && LIVE_PERMISSION.includes(p.status) && p.fromTime && p.toTime)
    .map((p) => ({ id: p.id, fromTime: p.fromTime!, toTime: p.toTime!, status: p.status!, reason: p.reason ?? "" }));
  const exit = approvedExit(todays.filter((p) => p.status === "APPROVED"), now, closingTime!);
  const base = {
    ...none, early: true, permission,
    approved: exit ? { id: exit.id, reason: exit.reason } : null,
    holidayWork: !!record.data()?.holidayWork,
  };
  if (!TEACHING_ROLES.has(role)) return base;

  const facultyId = await resolveFacultyMemberId(db, collegeId, uid);
  const left = periodsLeft(await getFacultyPeriodsForDate(db, collegeId, facultyId, today), now);
  if (left.length === 0) return base;

  const [adjSnap, sectionSnaps] = await Promise.all([
    college.collection("classAdjustments").where("facultyIds", "array-contains", facultyId).get(),
    db.getAll(...[...new Set(left.map((p) => p.slot.sectionId).filter(Boolean))].map((id) => college.collection("sections").doc(id))),
  ]);

  const permissions: PermissionWindow[] = todays;

  const pendingAdjustedSlotIds = new Set<string>();
  const pendingAdjustmentIds: string[] = [];
  for (const d of adjSnap.docs) {
    const a = d.data() as ClassAdjustment;
    if (a.status !== "PENDING" || a.requesterFacultyId !== facultyId) continue;
    let mine = false;
    // Only the legs that fall on today (a swap on two days has one of them today, or none).
    for (const leg of a.legs ?? []) if (leg.fromFacultyId === facultyId && legDateOf(a, leg) === today) { pendingAdjustedSlotIds.add(leg.slotId); mine = true; }
    if (mine) pendingAdjustmentIds.push(d.id);
  }

  const sectionName = new Map(sectionSnaps.map((s) => [s.id, String((s.data() as { name?: string } | undefined)?.name ?? "")]));
  const rows: Omit<RemainingPeriod, "coveredBy">[] = left.map((p) => ({
    slotId: p.slot.id,
    periodNumber: p.slot.periodNumber,
    startTime: p.startTime,
    endTime: p.endTime,
    subjectName: p.slot.subjectName ?? "",
    sectionId: p.slot.sectionId,
    sectionName: sectionName.get(p.slot.sectionId) ?? "",
    department: p.slot.department ?? "",
  }));
  const { periods, permissionIds } = markCoverage(rows, { now, pendingAdjustedSlotIds, permissions, leavePart });
  return {
    ...base, periods, uncovered: periods.filter((p) => !p.coveredBy),
    permissionIds, pendingAdjustmentIds: periods.some((p) => p.coveredBy === "ADJUSTMENT") ? pendingAdjustmentIds : [],
  };
}
