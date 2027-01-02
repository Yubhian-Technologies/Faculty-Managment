// Office units - the unit head's attendance tools for their own unit's staff: a day, a month, Correct Attendance and
// the missed check-ins / check-outs waiting for a decision. Who may: the unit's head, checked live on every call
// (decidingOfficeUnits). The writes are the shared ones (manualMark, regularizationServer).

import type { Firestore } from "firebase-admin/firestore";
import { isManualEditWindowOpen, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/attendance/attendanceWindow";
import { toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { istDateFromParts, istDateKey, istMidnightUTC } from "@/lib/attendance/istTime";
import { writeManualMark } from "@/lib/attendance/manualMark";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { effectiveStatus } from "@/lib/attendance/pendingDay";
import { buildRosterMonthlySummary, loadRosterFilledDays, type ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import {
  decideRegularization, fromForgot, loadLeaveChoices, regularizationsCol, returnRegularization, type Authorize,
} from "@/lib/attendance/regularizationServer";
import type { LeaveChoice } from "@/lib/attendance/regularization";
import { isOnApprovedLeaveToday } from "@/lib/leave/leaveStatusToday";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import type { MonthlySummaryRow } from "@/types";
import { decidingOfficeUnits, unitMembers } from "./server";

type Db = Firestore;

export class OfficeAttendanceError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface UnitStaff { uid: string; name: string; designation: string; unit: string }
export interface UnitDayRow extends UnitStaff { status: string; checkIn?: string; checkOut?: string; late?: boolean }
export type UnitStaffMonthRow = MonthlySummaryRow & { unit: string };
export interface Head { uid: string; collegeId: string; name: string }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The staff of the units this login heads, without themselves. 403 for anyone who heads none. */
export async function headedStaff(db: Db, head: Head): Promise<UnitStaff[]> {
  const { headed, standingInFor } = await decidingOfficeUnits(db, head.collegeId, head.uid);
  if (headed.length === 0) throw new OfficeAttendanceError("Only a unit head can see the unit's attendance.", 403);
  const lists = await Promise.all(headed.map(async (unit) => (await unitMembers(db, head.collegeId, unit)).map((m) => ({ ...m, unit }))));
  // Not the absent head, when someone stands in for them.
  return lists.flat().filter((m) => m.uid !== head.uid && !standingInFor?.includes(m.uid));
}

const rosterOf = (staff: UnitStaff[]): ExportRosterMember[] =>
  staff.map((s) => ({ uid: s.uid, name: s.name, department: s.unit, role: "COLLEGE_STAFF" }));

/** `known` = the head's staff when the caller has already read them (headedStaff). */
export async function unitDay(db: Db, head: Head, date: string, known?: UnitStaff[]): Promise<{ date: string; rows: UnitDayRow[] }> {
  if (!DATE_RE.test(date)) throw new OfficeAttendanceError("Select a date.");
  const staff = known ?? (await headedStaff(db, head));
  const [y, m] = date.split("-").map(Number);
  const days = await loadRosterFilledDays(db, head.collegeId, rosterOf(staff), y, m);
  const rows = staff.map((s) => {
    const rec = (days.get(s.uid) ?? []).find((r) => { const d = toAttendanceDate(r.date); return !!d && istDateKey(d) === date; });
    return {
      ...s, status: rec ? effectiveStatus(rec) : "",
      ...(rec?.checkIn ? { checkIn: rec.checkIn } : {}), ...(rec?.checkOut ? { checkOut: rec.checkOut } : {}),
      // A holiday worked has no cut-off.
      ...(rec && !(rec as { holidayWork?: unknown }).holidayWork && isLateCheckIn(rec.checkIn, rec.permittedCheckInTime, rec.lateAfter) ? { late: true } : {}),
    };
  });
  return { date, rows };
}

export async function unitStaffMonth(db: Db, head: Head, month: string): Promise<{ month: string; rows: UnitStaffMonthRow[] }> {
  const match = MONTH_RE.exec(month);
  if (!match) throw new OfficeAttendanceError("Select a month.");
  const staff = await headedStaff(db, head);
  const summary = await buildRosterMonthlySummary(db, head.collegeId, rosterOf(staff), Number(match[1]), Number(match[2]));
  return { month, rows: summary.map((s) => ({ ...s, unit: staff.find((x) => x.uid === s.facultyId)?.unit ?? s.department })) };
}

/** Correct Attendance for one of the unit's staff. */
export async function correctOfficeAttendance(db: Db, head: Head, raw: Record<string, unknown>, now = new Date()) {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const uid = str(raw.uid);
  const date = str(raw.date);
  const checkIn = str(raw.checkIn) || undefined;
  const checkOut = str(raw.checkOut) || undefined;
  const reason = str(raw.reason).slice(0, 300);
  if (!DATE_RE.test(date)) throw new OfficeAttendanceError("Select a date.");
  if (!checkIn && !checkOut) throw new OfficeAttendanceError("Enter a check-in time, a check-out time, or both.");
  if ((checkIn && !TIME_RE.test(checkIn)) || (checkOut && !TIME_RE.test(checkOut))) throw new OfficeAttendanceError("Enter times as HH:MM (24-hour).");
  if (!reason) throw new OfficeAttendanceError("Enter a reason.");

  const member = (await headedStaff(db, head)).find((s) => s.uid === uid);
  if (!member) throw new OfficeAttendanceError("You can correct the attendance of your unit's staff only.", 403);

  const [y, m, d] = date.split("-").map(Number);
  const docDate = istDateFromParts(y, m, d);
  if (docDate > istMidnightUTC(now)) throw new OfficeAttendanceError("Cannot mark attendance for a future date.");
  if (!isManualEditWindowOpen(docDate)) throw new OfficeAttendanceError(MANUAL_EDIT_WINDOW_CLOSED_MESSAGE, 403);
  if (await isOnApprovedLeaveToday(db, head.collegeId, uid, docDate)) {
    throw new OfficeAttendanceError(`${member.name} is on approved leave on this date, so attendance cannot be marked.`, 409);
  }

  const result = await writeManualMark({
    db, collegeId: head.collegeId, facultyId: uid,
    target: { name: member.name, department: member.unit, role: "COLLEGE_STAFF" },
    docDate, docSuffix: date, checkIn, checkOut, reason,
    marker: { uid: head.uid, name: `${head.name} (Unit Head, ${member.unit})`, label: `Your unit head (${head.name}, ${member.unit})` },
    attendancePath: "/college-staff/attendance",
    auditExtra: { unitName: member.unit, byUnitHead: { uid: head.uid } },
  });
  if (!result.ok) throw new OfficeAttendanceError(result.error, result.status);
  return { record: result.record };
}

/** The unit staff's days waiting for a decision. By who is in the unit now, so an older request is not lost. */
export async function officeRegularizationInbox(db: Db, head: Head): Promise<{ rows: AttendanceRegularization[]; leaveTypes: LeaveChoice[] }> {
  const uids = new Set((await headedStaff(db, head)).map((s) => s.uid));
  const college = db.collection("colleges").doc(head.collegeId);
  const [regs, forgot, leaveTypes] = await Promise.all([
    regularizationsCol(db, head.collegeId).where("status", "==", "PENDING").get(),
    college.collection("forgotCheckOuts").where("status", "==", "PENDING").get(),
    loadLeaveChoices(db, head.collegeId),
  ]);
  const rows = regs.docs.map((d) => d.data() as AttendanceRegularization).filter((r) => uids.has(r.uid));
  // The older Forgot Check-Out step, unless a regularization has taken the day over.
  const older = forgot.docs.filter((f) => uids.has(String(f.get("uid"))));
  if (older.length > 0) {
    const taken = await db.getAll(...older.map((f) => regularizationsCol(db, head.collegeId).doc(f.id)));
    older.forEach((f, i) => {
      if (!taken[i].exists) rows.push(fromForgot(f.id, f.data() as Parameters<typeof fromForgot>[1]));
    });
  }
  return { rows: rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)), leaveTypes };
}

/** DECIDE / RETURN one day of the unit's staff. */
export async function actOnOfficeRegularization(db: Db, head: Head, id: string, body: Record<string, unknown>) {
  if (!/^[A-Za-z0-9_-]{1,140}_\d{4}-\d{2}-\d{2}$/.test(id)) throw new OfficeAttendanceError("Request not found. It may have been deleted.", 404);
  const uids = new Set((await headedStaff(db, head)).map((s) => s.uid));
  const uid = id.slice(0, id.lastIndexOf("_"));
  const authorize: Authorize = async () => uids.has(uid);
  const viewer = { uid: head.uid, role: "UNIT_HEAD", name: `${head.name} (Unit Head)` };
  if (body.action === "DECIDE") {
    return { regularization: await decideRegularization(db, head.collegeId, viewer, { id, decision: body.decision, version: body.version }, authorize) };
  }
  if (body.action === "RETURN") {
    await returnRegularization(db, head.collegeId, viewer, id, typeof body.remarks === "string" ? body.remarks : "", authorize);
    return { ok: true };
  }
  throw new OfficeAttendanceError("Choose an action.");
}
