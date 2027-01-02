// Office unit head's dashboard: a day of the unit's staff with each person's timings, and their leave around it.
// Read only; the head is checked by headedStaff (./attendance.ts), which refuses anyone who heads no unit.

import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { lateAfterOf } from "@/lib/attendance/attendanceTimings";
import { loadAttendanceTimings } from "@/lib/attendance/attendanceTimingsServer";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { istDateFromParts, istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { isWorkingDayForRole } from "@/lib/attendance/workingDays";
import { unitAttendanceSource } from "@/lib/functionalUnits/attendanceSettings";
import { approverOf } from "@/lib/leave/approvalWaiting";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { isExpiredPending } from "@/lib/leave/expiry";
import { holidayNamesByDepartment } from "@/lib/leave/holidaysCount";
import { HALF_DAY_SPLIT, leaveDateKey, leavePartOn, type LeaveDayPart } from "@/lib/leave/leaveDayParts";
import type { LeaveRequest } from "@/types/leave";
import { headedStaff, OfficeAttendanceError, unitDay, type Head, type UnitDayRow } from "./attendance";
import { shiftOfPerson } from "./config";
import { loadUnitConfigs } from "./server";

type Db = Firestore;

/** How far ahead "Coming Up" looks. */
export const LEAVE_LOOKAHEAD_DAYS = 14;

export interface UnitDashRow extends UnitDayRow {
  timing: { label: string; start: string; end: string };
  lateAfter: string;
  leavePart: LeaveDayPart | null;
  holiday: string | null;
}

export interface UnitDashLeave {
  id: string;
  name: string;
  unit: string;
  type: string;
  from: string;
  to: string;
  days: number;
  /** The part of the shown day it covers; null = it does not cover that day. */
  part: LeaveDayPart | null;
  /** Who has to decide it; null = approved. */
  waitingFor: string | null;
}

export interface UnitDashboard { date: string; isToday: boolean; now: string; rows: UnitDashRow[]; leaves: UnitDashLeave[] }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export async function unitDashboard(db: Db, head: Head, date: string, at: Date = new Date()): Promise<UnitDashboard> {
  const today = istDateKey(at);
  if (!DATE_RE.test(date) || date > today) throw new OfficeAttendanceError("Select a date up to today.");
  const [y, m, d] = date.split("-").map(Number);
  const dayStart = istDateFromParts(y, m, d);
  const until = istDateKey(new Date(dayStart.getTime() + LEAVE_LOOKAHEAD_DAYS * DAY_MS));

  const staff = await headedStaff(db, head);
  const [day, configs, college, holidays, sundayOff, leaveSnap] = await Promise.all([
    unitDay(db, head, date, staff),
    loadUnitConfigs(db, head.collegeId),
    loadAttendanceTimings(db, head.collegeId),
    holidayNamesByDepartment(db, head.collegeId, dayStart, new Date(dayStart.getTime() + DAY_MS)),
    isSunday(dayStart) ? isWorkingDayForRole(db, head.collegeId, dayStart, "COLLEGE_STAFF").then((w) => !w) : Promise.resolve(false),
    // A leave date is stored as midnight, UTC or India time; 6 hours back covers both.
    REQUESTS_COL(head.collegeId, db).where("toDate", ">=", Timestamp.fromMillis(dayStart.getTime() - 6 * 3_600_000)).get(),
  ]);

  const byUid = new Map(staff.map((s) => [s.uid, s]));
  const leaves: UnitDashLeave[] = [];
  const partOf = new Map<string, LeaveDayPart>();
  for (const doc of leaveSnap.docs) {
    const r = { id: doc.id, ...doc.data() } as LeaveRequest & { isLateAttendancePenalty?: boolean };
    const who = byUid.get(r.uid);
    const pending = String(r.status).startsWith("PENDING");
    if (!who || r.isLateAttendancePenalty || (!pending && r.status !== "APPROVED") || (pending && isExpiredPending(r))) continue;
    const from = leaveDateKey(r.fromDate);
    const to = leaveDateKey(r.toDate);
    if (!from || !to || to < date || from > until) continue;
    const part = leavePartOn(r, date);
    if (part && !pending) partOf.set(r.uid, part);
    leaves.push({
      id: r.id, name: who.name, unit: who.unit, type: r.leaveTypeCode ?? "Other", from, to, days: r.totalDays, part,
      waitingFor: pending ? approverOf(r.status, r.unitRoute, r.approverStages, r.approverPost) ?? "Colleague Acceptance" : null,
    });
  }

  const rows = await Promise.all(day.rows.map(async (row): Promise<UnitDashRow> => {
    // A Functional Unit member works to that unit's timings, else their shift, else the college's.
    const unit = await unitAttendanceSource(db, head.collegeId, row.uid);
    const shift = unit ? null : shiftOfPerson(configs[row.unit], row.uid, date);
    const t = unit?.timings ?? shift ?? college;
    const leavePart = partOf.get(row.uid) ?? null;
    const start = leavePart === "FN" && t.startTime < HALF_DAY_SPLIT ? HALF_DAY_SPLIT : t.startTime;
    return {
      ...row,
      timing: { label: unit?.timings ? unit.unitName : shift?.name ?? "College Timings", start: t.startTime, end: t.endTime ?? "" },
      lateAfter: lateAfterOf({ startTime: start, graceMinutes: t.graceMinutes }),
      leavePart,
      holiday: holidays(row.unit).get(date) ?? (sundayOff ? "Sunday" : null),
    };
  }));

  leaves.sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
  return { date, isToday: date === today, now: istTimeHHMM(at), rows, leaves };
}
