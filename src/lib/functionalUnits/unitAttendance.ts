// Functional Units - the unit head's attendance tools for their members (faculty of any college of the campus).
//
//   unitMonth            - one row per faculty / supporting staff member for a month (Working Days, Present, Absent, Late ...), from each
//                          member's own college, through the same buildRosterMonthlySummary every college report uses.
//   correctUnitAttendance - Correct Attendance for one member's day (lib/attendance/manualMark.ts, the same write as
//                          attendance/manual, audited there as ATTENDANCE_MARKED / _CORRECTED with the unit), in the
//                          member's own college.
//
// Who: the head who decides the member's leave (lib/functionalUnits/leaveRoute.ts - their unit's head, or the main
// unit's head), checked live from the unit documents. The HOD keeps a read-only view (attendance/manual refuses them).

import type { Firestore } from "firebase-admin/firestore";
import { isManualEditWindowOpen, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/attendance/attendanceWindow";
import { istDateFromParts, istMidnightUTC } from "@/lib/attendance/istTime";
import { buildRosterMonthlySummary, type ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import { writeManualMark } from "@/lib/attendance/manualMark";
import { isOnApprovedLeaveToday } from "@/lib/leave/leaveStatusToday";
import type { AttendanceRecord, MonthlySummaryRow } from "@/types";
import { UnitError } from "./rules";
import { unitRoster } from "./roster";
import { canDecideUnitRoute, resolveUnitRoute } from "./leaveRoute";
import type { Actor } from "./server";

type Db = Firestore;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface UnitMonthRow extends MonthlySummaryRow {
  collegeId: string;
  collegeName: string;
  unitId: string;
  unitName: string;
  employeeId?: string;
}

const ROSTER_ROLES = new Set<ExportRosterMember["role"]>(["HOD", "PANEL_MEMBER", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF"]);

/** A month (YYYY-MM) of the unit's faculty (and sub-units' heads / members, for a main head). */
export async function unitMonth(db: Db, actor: Actor, unitId: string, month: string, now = new Date()): Promise<{ month: string; rows: UnitMonthRow[] }> {
  const m = MONTH_RE.exec(month);
  if (!m) throw new UnitError("Pick a month.");
  const year = Number(m[1]);
  const mon = Number(m[2]);
  const roster = await unitRoster(db, actor, unitId, now);
  const faculty = roster.rows.filter((r) => r.person.kind !== "STUDENT" && r.person.uid);
  const byCollege = new Map<string, typeof faculty>();
  for (const r of faculty) byCollege.set(r.person.collegeId, [...(byCollege.get(r.person.collegeId) ?? []), r]);

  const rows: UnitMonthRow[] = [];
  await Promise.all([...byCollege].map(async ([collegeId, list]) => {
    const users = await db.getAll(...list.map((r) => db.collection("colleges").doc(collegeId).collection("users").doc(r.person.uid!)));
    const members: ExportRosterMember[] = list.map((r, i) => {
      const u = users[i].data() as { role?: string; seatRoles?: string[] } | undefined;
      const role = u?.seatRoles?.includes("HOD") ? "HOD" : (u?.role as ExportRosterMember["role"] | undefined);
      return { uid: r.person.uid!, name: r.person.name, department: r.person.department, role: role && ROSTER_ROLES.has(role) ? role : "PANEL_MEMBER" };
    });
    const summary = await buildRosterMonthlySummary(db, collegeId, members, year, mon);
    for (const s of summary) {
      const r = list.find((x) => x.person.uid === s.facultyId)!;
      rows.push({ ...s, collegeId, collegeName: r.person.collegeName, unitId: r.unitId, unitName: r.unitName, ...(r.person.employeeId ? { employeeId: r.person.employeeId } : {}) });
    }
  }));
  const order = new Map(roster.units.map((u, i) => [u.id, i]));
  rows.sort((a, b) => (order.get(a.unitId)! - order.get(b.unitId)!) || a.facultyName.localeCompare(b.facultyName));
  return { month, rows };
}

/** Correct Attendance for one member's day, by the head who decides their leave. */
export async function correctUnitAttendance(
  db: Db, actor: Actor,
  raw: { collegeId?: unknown; uid?: unknown; date?: unknown; checkIn?: unknown; checkOut?: unknown; reason?: unknown },
  now = new Date(),
): Promise<{ record: AttendanceRecord & { id: string } }> {
  if (actor.kind !== "STAFF") throw new UnitError("Only the unit head corrects a member's attendance.", 403, "FORBIDDEN");
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const collegeId = str(raw.collegeId);
  const uid = str(raw.uid);
  const date = str(raw.date);
  const checkIn = str(raw.checkIn) || undefined;
  const checkOut = str(raw.checkOut) || undefined;
  const reason = str(raw.reason).slice(0, 300);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId) || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new UnitError("Select a member.");
  if (!DATE_RE.test(date)) throw new UnitError("Select a date.");
  if (!checkIn && !checkOut) throw new UnitError("Enter a check-in time, a check-out time, or both.");
  if ((checkIn && !TIME_RE.test(checkIn)) || (checkOut && !TIME_RE.test(checkOut))) throw new UnitError("Enter times as HH:MM (24-hour).");
  if (!reason) throw new UnitError("Enter a reason.");
  if (uid === actor.uid && collegeId === actor.collegeId) throw new UnitError("You can't correct your own attendance.", 403, "SELF");

  const route = await resolveUnitRoute(db, collegeId, uid);
  if (!route || route.locationId !== actor.locationId || !(await canDecideUnitRoute(db, actor, route))) {
    throw new UnitError("You can correct the attendance of your unit's members only.", 403, "FORBIDDEN");
  }

  const [y, mo, d] = date.split("-").map(Number);
  const docDate = istDateFromParts(y, mo, d);
  if (docDate > istMidnightUTC(now)) throw new UnitError("Cannot mark attendance for a future date.");
  if (!isManualEditWindowOpen(docDate)) throw new UnitError(MANUAL_EDIT_WINDOW_CLOSED_MESSAGE, 403, "WINDOW_CLOSED");

  const targetSnap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
  if (!targetSnap.exists) throw new UnitError("Person not found. The record may have been deleted.", 404, "NOT_FOUND");
  const target = targetSnap.data() as { name?: string; department?: string; role?: string };
  if (await isOnApprovedLeaveToday(db, collegeId, uid, docDate)) {
    throw new UnitError(`${target.name ?? "This person"} is on approved leave on this date — attendance cannot be marked.`, 409, "ON_LEAVE");
  }

  const result = await writeManualMark({
    db, collegeId, facultyId: uid, target, docDate, docSuffix: date, checkIn, checkOut, reason,
    marker: { uid: actor.uid, name: `${actor.name} (Unit Head, ${route.approverUnitName})`, label: `Your unit head (${actor.name}, ${route.approverUnitName})` },
    attendancePath: target.role === "HOD" ? "/hod/attendance" : target.role === "COLLEGE_STAFF" ? "/college-staff/attendance" : "/panel/attendance",
    auditExtra: { unitId: route.unitId, unitName: route.unitName, byUnitHead: { uid: actor.uid, collegeId: actor.collegeId } },
  });
  if (!result.ok) throw new UnitError(result.error, result.status);
  return { record: result.record };
}
