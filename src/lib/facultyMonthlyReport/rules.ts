// Faculty Monthly Report: one row per faculty member for one month - attendance, leave, permissions and classes
// posted - so a month can be read, filtered and downloaded person by person. Pure rules and the column list;
// server.ts loads the data. Every figure comes from the same source and counting rule the existing screens use
// (faculty attendance summary, leave register, student attendance sessions), so the numbers agree with them.

import type { LeaveTypeCode } from "@/types/leave";

/** Leave types with a column of their own. Anything else a person took lands in "Other Leave". */
export const REPORT_LEAVE_TYPES: LeaveTypeCode[] = ["CL", "SL", "SCL", "EL", "SH", "OD"];

export interface ClassTally {
  /** Submitted classes this person posted (all kinds below included). */
  conducted: number;
  /** Covered for a colleague on approved leave. */
  substitute: number;
  /** Taken over through Adjust / Swap a Class. */
  adjusted: number;
  /** Posted after the period's window closed (Late Marking). */
  lateMarked: number;
  /** Marked offline and synced later. */
  offline: number;
  /** Posted for them by the department office. */
  byOffice: number;
}

export interface PermissionTally {
  /** Approved short permissions (late arrival / stepping out) dated in the month. */
  approved: number;
  /** Their total minutes. */
  minutes: number;
  /** Standing Attendance Permissions (check-in / check-out) active on any day of the month. */
  standing: number;
}

export interface FacultyMonthlyRow {
  uid: string;
  name: string;
  department: string;
  role: string;
  // attendance (MonthlySummaryRow)
  workingDays: number;
  present: number;
  /** Absent (LOP): decided by the HOD or marked by hand. */
  absent: number;
  /** Not Checked In / Out, still waiting for a reason / leave and the HOD's decision. */
  pending: number;
  halfDay: number;
  onLeave: number;
  onDuty: number;
  lateArrivals: number;
  // leave register (computeMonthlyLeaveSummary)
  leaveByType: Partial<Record<LeaveTypeCode, number>>;
  otherLeave: number;
  lopDays: number;
  /** Casual / sick / special / earned / short leave days. On Duty is not a leave and is kept apart. */
  leaveTotal: number;
  permissions: PermissionTally;
  classes: ClassTally;
}

export const EMPTY_CLASSES: ClassTally = { conducted: 0, substitute: 0, adjusted: 0, lateMarked: 0, offline: 0, byOffice: 0 };
export const EMPTY_PERMISSIONS: PermissionTally = { approved: 0, minutes: 0, standing: 0 };

/** The fields of a student attendance session this report reads. */
export interface SessionLite {
  facultyId?: string;
  status?: string;
  substituteForFacultyId?: string | null;
  classAdjustment?: unknown;
  lateMark?: unknown;
  markedOffline?: unknown;
  postedBy?: string | null;
}

/** Classes posted per person. Only SUBMITTED sessions count (a draft is not a class held). */
export function tallyClasses(sessions: SessionLite[]): Map<string, ClassTally> {
  const out = new Map<string, ClassTally>();
  for (const s of sessions) {
    if (s.status !== "SUBMITTED" || !s.facultyId) continue;
    const t = out.get(s.facultyId) ?? { ...EMPTY_CLASSES };
    out.set(s.facultyId, t);
    t.conducted++;
    if (s.substituteForFacultyId) t.substitute++;
    if (s.classAdjustment) t.adjusted++;
    if (s.lateMark) t.lateMarked++;
    if (s.markedOffline) t.offline++;
    if (s.postedBy === "OFFICE") t.byOffice++;
  }
  return out;
}

export interface PermissionRequestLite { uid?: string; date?: string; status?: string; minutes?: number }
export interface StandingPermissionLite { uid?: string; from?: string; to?: string; status?: string }

/** Permissions per person for the month [from, to] (YYYY-MM-DD, inclusive). Pending and rejected ones are not counted. */
export function tallyPermissions(
  requests: PermissionRequestLite[],
  standing: StandingPermissionLite[],
  from: string,
  to: string
): Map<string, PermissionTally> {
  const out = new Map<string, PermissionTally>();
  const of = (uid: string) => {
    const t = out.get(uid) ?? { ...EMPTY_PERMISSIONS };
    out.set(uid, t);
    return t;
  };
  for (const r of requests) {
    if (!r.uid || r.status !== "APPROVED" || !r.date || r.date < from || r.date > to) continue;
    const t = of(r.uid);
    t.approved++;
    t.minutes += Number(r.minutes) || 0;
  }
  for (const p of standing) {
    if (!p.uid || p.status !== "ACTIVE" || !p.from || !p.to || p.from > to || p.to < from) continue;
    of(p.uid).standing++;
  }
  return out;
}

export const monthBounds = (year: number, month: number) => {
  const mm = String(month).padStart(2, "0");
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}` };
};

export const hoursText = (minutes: number) => (minutes <= 0 ? "0" : (Math.round((minutes / 60) * 10) / 10).toString());

export interface ReportColumn { label: string; group: string; value: (r: FacultyMonthlyRow) => string | number }

/** The table's and every download's columns, in order. */
export const REPORT_COLUMNS: ReportColumn[] = [
  { label: "Faculty", group: "", value: (r) => r.name },
  { label: "Department", group: "", value: (r) => r.department },
  { label: "Role", group: "", value: (r) => r.role },
  { label: "Working Days", group: "Attendance", value: (r) => r.workingDays },
  { label: "Present", group: "Attendance", value: (r) => r.present },
  { label: "Waiting for HOD", group: "Attendance", value: (r) => r.pending },
  { label: "Absent (LOP)", group: "Attendance", value: (r) => r.absent },
  { label: "Half Day", group: "Attendance", value: (r) => r.halfDay },
  { label: "Late Arrivals", group: "Attendance", value: (r) => r.lateArrivals },
  { label: "On Duty", group: "Attendance", value: (r) => r.onDuty },
  ...REPORT_LEAVE_TYPES.filter((c) => c !== "OD").map((c): ReportColumn => ({ label: c, group: "Leave Taken (Days)", value: (r) => r.leaveByType[c] ?? 0 })),
  { label: "Other", group: "Leave Taken (Days)", value: (r) => r.otherLeave },
  { label: "LOP", group: "Leave Taken (Days)", value: (r) => r.lopDays },
  { label: "Total Leave", group: "Leave Taken (Days)", value: (r) => r.leaveTotal },
  { label: "Approved", group: "Permissions", value: (r) => r.permissions.approved },
  { label: "Hours", group: "Permissions", value: (r) => hoursText(r.permissions.minutes) },
  { label: "Standing", group: "Permissions", value: (r) => r.permissions.standing },
  { label: "Classes Conducted", group: "Classes", value: (r) => r.classes.conducted },
  { label: "As Substitute", group: "Classes", value: (r) => r.classes.substitute },
  { label: "Adjusted / Swapped", group: "Classes", value: (r) => r.classes.adjusted },
  { label: "Marked Late", group: "Classes", value: (r) => r.classes.lateMarked },
  { label: "Marked Offline", group: "Classes", value: (r) => r.classes.offline },
  { label: "Posted by Office", group: "Classes", value: (r) => r.classes.byOffice },
];

/** Header text with its group, for a flat file: "Leave Taken (Days) - CL". */
export const flatHeader = (c: ReportColumn) => (c.group ? `${c.group} - ${c.label}` : c.label);

/** Totals row over the rows given (the numeric columns only). */
export function totalsRow(rows: FacultyMonthlyRow[]): (string | number)[] {
  return REPORT_COLUMNS.map((c, i) => {
    if (i === 0) return "Total";
    let sum = 0;
    let numeric = false;
    for (const r of rows) {
      const v = c.value(r);
      if (typeof v === "number") { sum += v; numeric = true; }
      else if (c.label === "Hours") { sum += Number(v) || 0; numeric = true; }
    }
    return numeric ? Math.round(sum * 10) / 10 : "";
  });
}
