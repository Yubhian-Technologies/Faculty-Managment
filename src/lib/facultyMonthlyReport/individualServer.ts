import { personDays } from "@/lib/attendance/suspendedDay";
import { loadSuspendedDays } from "@/lib/attendance/suspendedDayServer";
import type { Firestore } from "firebase-admin/firestore";
import { getMonthRecords } from "@/lib/attendance/monthRecordsRead";
import { closeMissedCheckouts, toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { fillMissingDays } from "@/lib/attendance/fillMissingDays";
import { holidayNamesByDepartment } from "@/lib/leave/holidaysCount";
import { istDateKey, istMonthBounds } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { resolveFaceRegisteredAt } from "@/lib/attendance/registration";
import { getWorkingDayWeightsForRole } from "@/lib/attendance/workingDays";
import type { ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import type { AttendanceRecord, UserRole } from "@/types";
import { buildDays, classTags, type ClassSessionLite, type IndividualClass, type IndividualPermission, type IndividualReport } from "./individual";
import { loadFacultyMonthlyReport } from "./server";
import { monthBounds } from "./rules";

export async function loadIndividualReport(db: Firestore, collegeId: string, member: ExportRosterMember, year: number, month: number): Promise<IndividualReport & { notes: string[] }> {
  const college = db.collection("colleges").doc(collegeId);
  const { from, to } = monthBounds(year, month);
  const { monthStart, monthEnd } = istMonthBounds(year, month);

  const [summary, recordsSnap, registeredAt, workingDays, permissionsSnap, sessionsSnap] = await Promise.all([
    loadFacultyMonthlyReport(db, collegeId, [member], year, month),
    getMonthRecords(college.collection("attendanceRecords").where("facultyId", "==", member.uid), monthStart, monthEnd),
    resolveFaceRegisteredAt(db, collegeId, member.uid, member.role),
    getWorkingDayWeightsForRole(db, collegeId, monthStart, monthEnd, member.role as UserRole),
    college.collection("permissionRequests").where("uid", "==", member.uid).get(),
    college.collection("studentAttendance").where("status", "==", "SUBMITTED").where("facultyId", "==", member.uid).where("date", ">=", from).where("date", "<=", to).get(),
  ]);

  // The same pipeline the person's own monthly view runs, so the days agree with it.
  const records = recordsSnap.docs
    .map((d) => ({ ...(d.data() as AttendanceRecord), id: d.id, ref: d.ref, resolvedDate: toAttendanceDate((d.data() as AttendanceRecord).date) }))
    .filter((r) => r.resolvedDate && r.resolvedDate >= monthStart && r.resolvedDate < monthEnd);
  await closeMissedCheckouts(db, records);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omitted on purpose
  const real = records.map(({ ref: _ref, resolvedDate: _resolvedDate, ...rec }) => rec);
  const filled = fillMissingDays(real, monthStart, monthEnd, registeredAt, { collegeId, facultyId: member.uid, facultyName: member.name, department: member.department }, new Date(), new Set(workingDays.keys()), (await holidayNamesByDepartment(db, collegeId, monthStart, monthEnd))(member.department), personDays(await loadSuspendedDays(db, collegeId), member.uid));

  const byDate = new Map<string, { status: string; checkIn?: string; checkOut?: string; late: boolean; leaveId?: string }>();
  for (const r of filled) {
    const d = toAttendanceDate(r.date);
    if (!d) continue;
    byDate.set(istDateKey(d), {
      status: r.status, checkIn: r.checkIn, checkOut: r.checkOut,
      late: r.status === "PRESENT" && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter),
      leaveId: r.leaveApplicationId,
    });
  }

  // Leave names of the leave days (one read each, a month has few).
  const leaveIds = Array.from(new Set(Array.from(byDate.values()).map((v) => v.leaveId).filter((v): v is string => !!v)));
  const leaveNames = new Map<string, string>();
  await Promise.all(leaveIds.map(async (id) => {
    const snap = await college.collection("leaveRequests").doc(id).get().catch(() => null);
    const x = snap?.data() as { leaveTypeCode?: LeaveTypeCode; isOtherRequest?: boolean } | undefined;
    leaveNames.set(id, x?.leaveTypeCode ? LEAVE_TYPE_LABELS[x.leaveTypeCode] ?? x.leaveTypeCode : x?.isOtherRequest ? "Other Leave" : "Leave");
  }));

  const permissions = new Map<string, IndividualPermission[]>();
  for (const d of permissionsSnap.docs) {
    const p = d.data() as { date?: string; status?: string; fromTime?: string; toTime?: string; minutes?: number; reason?: string };
    if (p.status !== "APPROVED" || !p.date || p.date < from || p.date > to) continue;
    permissions.set(p.date, [...(permissions.get(p.date) ?? []), { from: p.fromTime ?? "", to: p.toTime ?? "", minutes: Number(p.minutes) || 0, reason: p.reason ?? "" }]);
  }
  const classes = new Map<string, IndividualClass[]>();
  for (const d of sessionsSnap.docs) {
    const s = d.data() as ClassSessionLite;
    if (!s.date) continue;
    classes.set(s.date, [...(classes.get(s.date) ?? []), { period: Number(s.periodNumber) || 0, subject: s.subjectName ?? "", section: s.sectionName ?? "", tags: classTags(s) }]);
  }

  return {
    year, month,
    person: { uid: member.uid, name: member.name, department: member.department, role: summary.rows[0]?.role ?? member.role },
    summary: summary.rows[0],
    days: buildDays(year, month, byDate, (id) => leaveNames.get(id) ?? "Leave", permissions, classes),
    notes: summary.notes,
  };
}
