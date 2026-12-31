import type { Timestamp } from "firebase/firestore";
import type { UserRole } from "./core";

// ─── Attendance Record (one per faculty per working day) ──────────────────────

export type AttendanceStatus =
  | "PRESENT"
  | "ABSENT"
  | "HALF_DAY"
  | "ON_LEAVE"
  | "ON_DUTY"
  | "HOLIDAY"
  | "WEEKEND"
  // Pending (lib/attendance/pendingDay.ts): a missing punch waits for a reason / leave and the HOD's decision.
  | "NOT_CHECKED_IN"
  | "NOT_CHECKED_OUT";

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: "Present",
  ABSENT: "Loss of Pay",
  HALF_DAY: "Half Day",
  ON_LEAVE: "On Leave",
  ON_DUTY: "On Duty",
  HOLIDAY: "Holiday",
  WEEKEND: "Weekend",
  NOT_CHECKED_IN: "Not Checked In",
  NOT_CHECKED_OUT: "Not Checked Out",
};

export interface AttendanceRecord {
  id: string;
  collegeId: string;
  facultyId: string;
  facultyName: string;
  department: string;
  date: Timestamp;              // normalised to midnight of that day
  status: AttendanceStatus;
  checkIn?: string;             // "HH:MM" 24h (from biometric or manual)
  checkOut?: string;            // "HH:MM" 24h
  /** The older Forgot Check-Out step (before Dec 2026; now an attendance regularization): the reason sent at the next check-in and its decision. */
  forgotCheckOut?: {
    status: "PENDING" | "ACCEPTED" | "REJECTED";
    reason: string;
    submittedAt?: unknown;
    decidedByName?: string;
    decidedAt?: unknown;
    remark?: string;
  };
  /** Holiday check-in (lib/attendance/holidayWork.ts): a day off the person chose to work, with the reason given. An Extra Day Worked once checked out. */
  holidayWork?: { reason: string; kind: "HOLIDAY" | "SUNDAY"; name: string };
  /** Listed for a class-work-suspended day when the record was written (lib/attendance/suspendedDay.ts). */
  suspendedDay?: "MUST" | "MAY";
  /** Checked in, never checked out (set when a Forgot Check-Out reason is sent). */
  missedCheckOut?: boolean;
  source: "MANUAL" | "BIOMETRIC" | "SYSTEM" | "IMPORTED";
  markedBy?: string;            // uid of staff who marked manually
  // Self-check-in/out verification metadata (source === "BIOMETRIC" only).
  // Face matching runs entirely in the faculty's browser — no photo is ever
  // uploaded, only the resulting distance/verified flag is recorded here.
  checkInLocation?: { latitude: number; longitude: number };
  checkInFaceMatchDistance?: number;
  checkInVerified?: boolean;
  checkOutLocation?: { latitude: number; longitude: number };
  checkOutFaceMatchDistance?: number;
  checkOutVerified?: boolean;
  /** A self check-out before the college's End Time (lib/attendance/earlyCheckOut.ts): the reason given, the
   *  closing time in force, and how the classes still left were covered. */
  earlyCheckOut?: {
    reason: string;
    closingTime: string | null;
    permissionIds?: string[];
    adjustmentIds?: string[];
    periods?: { periodNumber: number; startTime: string; endTime: string; subjectName: string; coveredBy: "ADJUSTMENT" | "PERMISSION" | "LEAVE" | null }[];
  };
  /** "Check out anyway": the person left with requests still waiting for their decision (lib/checkOutBlockers). */
  checkOutBlockerOverride?: {
    reason: string;
    atMs: number;
    items: { type: string; label: string; count: number; capped?: boolean }[];
  };
  leaveApplicationId?: string;  // populated when status is ON_LEAVE
  leaveTypeCode?: string | null; // derived on read when status is ON_LEAVE
  leaveTypeLabel?: string | null;
  onDutyRequestId?: string;     // populated when status is ON_DUTY
  permissionRequestId?: string; // populated for partial-day permission
  // Snapshot of AttendanceCheckInPermission.permittedCheckInTime, copied onto
  // the record at the moment checkIn is set (whichever route sets it - self
  // check-in, HOD manual mark, or import) if a permission for that person/day
  // existed at that time - see lib/attendance/lateStatus.ts's isLateCheckIn,
  // which every "Late" badge/count in the app derives from. Kept as a
  // snapshot rather than re-resolved live on every read so a permission
  // granted AFTER the fact (or later revoked) never silently changes how an
  // already-recorded day reads.
  permittedCheckInTime?: string; // "HH:MM" 24h
  // The college's Late cut-off in force when this check-in was recorded ("HH:MM": a check-in AFTER it is Late), from
  // its Attendance Timings (start time + grace). Absent on records from before colleges set their own = 09:05.
  lateAfter?: string;
  remarks?: string;
  // Given by the faculty member themselves at self check-in time, when their
  // check-in is Late (see lib/attendance/lateStatus.ts's isLateCheckIn) -
  // required server-side in that case (api/college/attendance/check-in).
  // Distinct from `remarks` above, which is an approver's own note, not the
  // requester's - visible to HOD/Principal on the attendance roster/report.
  lateReason?: string;
  /** Set when an HOD decided a pending day (lib/attendance/regularization.ts): what they decided, by whom, when. */
  regularization?: { id: string; outcome: "PRESENT" | "HALF_DAY" | "LEAVE" | "LOP"; byName: string; at: string; leaveTypeCode?: string; half?: "FN" | "AN" };
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Late Check-In Permission (HOD-granted grace, one faculty, one day) ────────
// Distinct from permissionRequestId above (a faculty's own request for
// partial-day leave, "Permission & On-Duty") - this is the opposite
// direction: an HOD proactively excusing a late arrival in advance (e.g.
// "Dr. Anil is coming late today, that's fine"). A FULL exemption for the
// whole day, not a raised-but-still-enforced cutoff - once granted, that
// faculty member's own self-check-in never gets flagged Late or draws down
// toward the 3-late -> 0.5 CL penalty (lib/leave/lateAttendancePenalty.ts)
// no matter how late it actually lands. One per (uid, date) - doc id
// `${uid}_${dateISO}`, same keying convention as attendanceRecords.
export interface AttendanceCheckInPermission {
  id: string;
  collegeId: string;
  uid: string;
  facultyName: string;
  department: string;
  date: Timestamp;
  // "HH:MM" 24h - the time agreed with the faculty member, kept as a record
  // of what was granted. NOT an enforced cutoff - see isLateCheckIn, which
  // treats this field's mere presence as "never late today", regardless of
  // the value or the actual check-in time.
  permittedCheckInTime: string;
  reason: string;
  grantedBy: string;            // uid of the HOD who granted it
  grantedByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Roster monthly export (department-wide / college-wide CSV) ───────────────
// One row per person for the whole month - counts derived from running
// fillMissingDays once per roster member and tallying each real/synthesized
// day's status, sorted by department then name (see
// buildRosterMonthlySummary). Deliberately not one row per person per day -
// at real headcounts (hundreds to thousands of people) that produces tens of
// thousands of CSV rows for one month, which is both slow to open and not
// what anyone actually wants from a monthly export (the day-by-day breakdown
// for one person is still available from that person's own "My Attendance"/
// PersonMonthlyAttendanceView export).

export interface MonthlySummaryRow {
  facultyId: string;
  facultyName: string;
  role: string;          // human-readable label: "HOD" | "Faculty" | "Principal" | "Vice Principal" | ...
  department: string;
  totalDays: number;      // days actually counted - excludes future days and any day before face registration
  present: number;
  absent: number;         // Loss of Pay - decided by the HOD, or marked by hand
  /** Not Checked In / Not Checked Out days still waiting for a reason / leave and the HOD (lib/attendance/pendingDay.ts). */
  pending?: number;
  halfDay: number;
  onLeave: number;
  onDuty: number;
  holiday: number;
  lateArrivals: number;   // of the `present` days, how many had a check-in after the 9:05 cutoff
}

// ─── Monthly Attendance Summary ───────────────────────────────────────────────
// Aggregated each time attendance is marked. doc id: `${facultyId}_${year}_${month}`

export interface AttendanceSummary {
  id: string;
  collegeId: string;
  facultyId: string;
  facultyName: string;
  department: string;
  year: number;
  month: number;              // 1–12
  totalWorkingDays: number;
  present: number;
  absent: number;
  halfDay: number;
  onLeave: number;
  onDuty: number;
  holiday: number;
  lossOfPayDays: number;      // absent days without approved leave
  updatedAt: Timestamp;
}

// ─── Academic Calendar Holiday ─────────────────────────────────────────────────

export type HolidayType = "NATIONAL" | "REGIONAL" | "COLLEGE" | "RESTRICTED" | "FESTIVAL" | "PUBLIC";

export const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  NATIONAL: "National",
  REGIONAL: "Regional",
  COLLEGE: "College",
  RESTRICTED: "Restricted",
  FESTIVAL: "Festival",
  PUBLIC: "Public Holiday",
};

// Who the holiday applies to. Only "BOTH" holidays are working-day exclusions
// for faculty (see holidaysCount.ts) - a students-only holiday (e.g. a study
// holiday) doesn't exempt faculty from attendance/leave-day counting.
export type HolidayAudience = "STUDENTS" | "BOTH";

export const HOLIDAY_AUDIENCE_LABELS: Record<HolidayAudience, string> = {
  STUDENTS: "Students only",
  BOTH: "Faculty & Students",
};

// What kind of holiday a record is. Absent = "REGULAR" (every holiday created
// before categories existed).
//   REGULAR          the yearly list (national / regional / college ...). Everyone.
//   BRIDGE           a day between two holidays (Mon + Wed -> Tue) so people get a
//                    long break. Everyone. May carry a compensatory Sunday that
//                    runs the bridged weekday's timetable - the Principal decides
//                    whether that Sunday is actually worked.
//   CLASS_SUSPENDED  classes suspended at short notice (a death, bandh, cyclone,
//                    flood ...). Students always; faculty only when `appliesTo` is BOTH.
export type HolidayCategory = "REGULAR" | "BRIDGE" | "CLASS_SUSPENDED";

export const HOLIDAY_CATEGORY_LABELS: Record<HolidayCategory, string> = {
  REGULAR: "Regular Holiday",
  BRIDGE: "Compensatory Holiday",
  CLASS_SUSPENDED: "Classwork Suspended",
};

// General = the usual holidays; Special = unplanned ones (bandh, cyclone, classwork suspended ...). A label for
// display and filtering only - it changes no rule. Absent = "GENERAL" (every holiday saved before it existed).
export type HolidayKind = "GENERAL" | "SPECIAL";

export const HOLIDAY_KIND_LABELS: Record<HolidayKind, string> = {
  GENERAL: "General Holiday",
  SPECIAL: "Special Holiday",
};

export interface Holiday {
  id: string;
  collegeId: string;
  date: Timestamp;
  name: string;
  type: HolidayType;
  // Absent on holidays created before this field existed - treat as "BOTH"
  // everywhere it's read (holidaysCount.ts), matching their prior behavior.
  appliesTo?: HolidayAudience;
  category?: HolidayCategory;
  holidayKind?: HolidayKind;
  // May hostellers go out (outing) on this day? Absent = not stated.
  hostelersOutingAllowed?: boolean;
  // BRIDGE only. The Sunday (YYYY-MM-DD) that makes up for this day and the
  // weekday whose timetable it runs; `compensatoryEnabled` is the Principal's
  // switch - until it is on, the Sunday stays an ordinary day off.
  compensatoryDateKey?: string;
  compensatoryFollowsDay?: "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT";
  compensatoryEnabled?: boolean;
  // Only for these years of study and / or branches (department names; a section matches by its department or
  // the branch it feeds). Absent / empty = the whole college. Rules in lib/college/holidayScope.ts.
  years?: number[];
  departments?: string[];
  /** Read-only, added by GET /api/college/holidays for staff on a scoped holiday: a day off for the caller's branch. */
  offForMe?: boolean;
  academicYear: string;       // "2025-26"
  createdAt: Timestamp;
}

// One line of the login "tomorrow" pop-up (GET /api/college/holidays/upcoming).
export interface UpcomingNotice {
  id: string;
  kind: HolidayCategory | "SEM_BREAK" | "COMPENSATORY_WORKING_DAY";
  label: string;
  title: string;
  // Sem break only: the last day of the break (YYYY-MM-DD).
  untilKey?: string;
  hostelersOutingAllowed?: boolean;
  // Compensatory working day only: the weekday whose timetable runs.
  followsDay?: string;
}

// ─── Sem Break (students only) ────────────────────────────────────────────────
// A winter or summer semester break for students. Faculty keep working. doc id
// = `${academicYear}_${kind}`, so setting it again overwrites. Separate from
// the all-roles SummerHoliday below, which is left as it was.
export type SemBreakKind = "WINTER" | "SUMMER";

export const SEM_BREAK_LABELS: Record<SemBreakKind, string> = {
  WINTER: "Winter Sem Break",
  SUMMER: "Summer Sem Break",
};

export interface SemBreak {
  id: string;
  collegeId: string;
  academicYear: string;
  kind: SemBreakKind;
  fromDate: Timestamp;
  toDate: Timestamp;
  hostelersOutingAllowed?: boolean;
  createdBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Summer Holidays (one continuous break period per academic year) ──────────
// Distinct from the single-date Holiday above - College Office sets a single
// from/to range per academic year (doc id = academicYear, so there's only
// ever one). Surfaced as an informational banner in the dashboard shell
// (components/layout/SummerHolidayBanner.tsx, rendered from
// (dashboard)/layout.tsx - every role, every page) starting the day before
// `fromDate` and staying up through `toDate` - never enforced server-side
// against leave applications, purely informational.
export interface SummerHoliday {
  id: string;              // == academicYear
  collegeId: string;
  academicYear: string;    // "2025-26"
  fromDate: Timestamp;
  toDate: Timestamp;
  createdBy: string;
  createdByName: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// ─── Working Day Override ──────────────────────────────────────────────────
// Flips a normally-off Sunday into a working day for specific roles - e.g.
// the Principal alone, or a subset of faculty, coming in for an inspection or
// event. Maintained in the same Office/Principal/VP-only Settings screen as
// Holidays (see academics/holidays/page.tsx) but kept as its own
// collection since it targets specific roles rather than everyone, and
// exempts nobody by default - only the listed roles are affected; anyone else
// still gets the day off as usual. See lib/attendance/workingDays.ts for how
// this overrides the hardcoded Sunday rule (isSunday in attendanceWindow.ts)
// on a per-date, per-role basis for both self-attendance check-in and leave
// day counting (dayCounter.ts's countWorkingDays).
export interface WorkingDayOverride {
  id: string;
  collegeId: string;
  date: Timestamp;
  reason: string;
  roles: UserRole[];           // which roles are required to work this day
  // Whether the named roles are only required for half the day - e.g. a
  // forenoon-only inspection. Absent/false means the full day, same
  // convention as LeaveRequest.isHalfDay. Purely informational for
  // self-attendance check-in (still a single check-in/check-out for the
  // day), but a half day only draws down HALF a leave day if the requester
  // takes leave on it instead of coming in - see countWorkingDays'
  // workingDayWeights param in dayCounter.ts.
  isHalfDay?: boolean;
  // Which half - only meaningful when isHalfDay is true. Same convention as
  // LeaveRequest.halfDaySession.
  halfDaySession?: "FN" | "AN";
  academicYear: string;        // "2025-26"
  createdAt: Timestamp;
}
