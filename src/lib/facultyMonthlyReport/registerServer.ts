import type { Firestore } from "firebase-admin/firestore";
import { loadRosterFilledDays, type ExportRosterMember } from "@/lib/attendance/rosterMonthlyExport";
import { toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { designationLabel } from "@/lib/designations/config";
import { isPendingStatus } from "@/lib/attendance/pendingDay";
import type { LeaveRequest } from "@/types/leave";
import {
  leaveHalves, registerMarks, registerRemarks,
  type AttendanceRegister, type RegisterDayInput, type RegisterLeave, type RegisterPerson,
} from "./register";

const IN_LIMIT = 30;
const ROLE_LABEL: Record<string, string> = { PANEL_MEMBER: "Faculty", HOD: "HOD" };

const chunk = <T,>(list: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

/** The Attendance Register of a roster for one month: per department, per person, an FN and an AN mark per day. */
export async function loadAttendanceRegister(db: Firestore, collegeId: string, roster: ExportRosterMember[], year: number, month: number): Promise<AttendanceRegister> {
  const days = new Date(year, month, 0).getDate();
  const notes: string[] = [];
  if (roster.length === 0) return { year, month, days, departments: [], notes };
  const college = db.collection("colleges").doc(collegeId);
  const uids = roster.map((m) => m.uid);
  const prefix = `${year}-${String(month).padStart(2, "0")}`;

  const leavesPart = Promise.all(
    chunk(uids, IN_LIMIT).map(async (group) => (await college.collection("leaveRequests").where("uid", "in", group).get()).docs)
  ).then((parts) => {
    const byUid = new Map<string, RegisterLeave[]>();
    for (const d of parts.flat()) {
      const r = d.data() as LeaveRequest;
      if (r.status !== "APPROVED" || !r.uid) continue;
      byUid.set(r.uid, [...(byUid.get(r.uid) ?? []), {
        code: r.leaveTypeCode ?? (r.isOtherRequest ? "OL" : "LV"),
        fromDate: r.fromDate, toDate: r.toDate, isHalfDay: r.isHalfDay, halfDaySession: r.halfDaySession,
        firstDayHalf: (r as { firstDayHalf?: "AN" | null }).firstDayHalf, lastDayHalf: (r as { lastDayHalf?: "FN" | null }).lastDayHalf,
      }]);
    }
    return byUid;
  }).catch((err) => {
    console.error("[attendanceRegister] leave", err);
    notes.push("Leave could not be read; leave days show as their attendance only.");
    return new Map<string, RegisterLeave[]>();
  });

  const designationPart = Promise.all(
    chunk(uids, IN_LIMIT).map(async (group) => (await college.collection("facultyMembers").where("userUid", "in", group).select("userUid", "designation").get()).docs)
  ).then((parts) => {
    const byUid = new Map<string, string>();
    for (const d of parts.flat()) {
      const x = d.data() as { userUid?: string; designation?: string };
      if (x.userUid && x.designation) byUid.set(x.userUid, designationLabel(x.designation));
    }
    return byUid;
  }).catch((err) => {
    console.error("[attendanceRegister] designation", err);
    return new Map<string, string>();
  });

  const [filled, leaves, designations] = await Promise.all([loadRosterFilledDays(db, collegeId, roster, year, month), leavesPart, designationPart]);

  const people = roster.map((m): RegisterPerson & { department: string } => {
    const byDate = new Map<string, RegisterDayInput>();
    for (const r of filled.get(m.uid) ?? []) {
      const d = toAttendanceDate(r.date);
      if (!d) continue;
      byDate.set(istDateKey(d), {
        status: r.status, checkIn: r.checkIn, checkOut: r.checkOut,
        late: r.status !== "ABSENT" && r.status !== "NOT_CHECKED_IN" && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter),
      });
    }
    const own = leaves.get(m.uid) ?? [];
    const fn: string[] = [], an: string[] = [];
    let waiting = 0;
    for (let day = 1; day <= days; day++) {
      const date = `${prefix}-${String(day).padStart(2, "0")}`;
      if (isPendingStatus(byDate.get(date)?.status)) waiting++;
      const marks = registerMarks(byDate.get(date), leaveHalves(own, date));
      fn.push(marks.fn);
      an.push(marks.an);
    }
    return {
      uid: m.uid, name: m.name, department: m.department || "-",
      designation: designations.get(m.uid) ?? (m.role === "HOD" ? "HOD" : ""),
      role: ROLE_LABEL[m.role] ?? m.role,
      fn, an, remarks: registerRemarks(fn, an, waiting),
    };
  });

  people.sort((x, y) => x.department.localeCompare(y.department) || x.name.localeCompare(y.name));
  // Each department in its arranged order (Arrange Order on the Staff Profiles page), the same as the other reports.
  const arranged = await arrangeFacultyRows(db, collegeId, people, (p) => ({ department: p.department, userUid: p.uid }));

  const departments = new Map<string, RegisterPerson[]>();
  for (const { department, ...p } of arranged) departments.set(department, [...(departments.get(department) ?? []), p]);
  return { year, month, days, departments: Array.from(departments, ([name, list]) => ({ name, people: list })), notes };
}
