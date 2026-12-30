// Bug Reports: any signed-in person reports a problem with a screenshot; the Super Admin works through them.
// Stored platform-wide in `bugReports/{id}` (a login may have no college - Management, Finance, location roles).

export const BUG_REPORT_STATUSES = ["PENDING", "IN_PROGRESS", "RESOLVED"] as const;
export type BugReportStatus = (typeof BUG_REPORT_STATUSES)[number];

export const BUG_REPORT_STATUS_LABELS: Record<BugReportStatus, string> = {
  PENDING: "Pending", IN_PROGRESS: "In Progress", RESOLVED: "Resolved",
};

/** Every role that can sign in and raise a report. A new role must be added here to reach the module. */
export const REPORTER_ROLES = [
  "SUPER_ADMIN", "MANAGEMENT", "ADMINISTRATION", "HR_ADMIN", "ADMIN_OFFICE", "LOCATION_STAFF_ADMIN", "LOCATION_DEPT_HEAD",
  "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR", "HOD", "DEPARTMENT_OFFICE", "COLLEGE_OFFICE", "COLLEGE_STAFF",
  "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "RND_COORDINATOR", "PLACEMENT_DEPT", "LIBRARY", "HOSTEL", "PD",
  "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "SCHOLARSHIP_CELL", "COLLEGE_ACCOUNTS", "PANEL_MEMBER", "ACCOUNTS",
  "FINANCE", "PURCHASE_DEPT", "STUDENT",
];

export interface BugReportHistoryEntry {
  /** SUBMITTED, the status the report was moved to, or FEEDBACK (the reporter's answer to a resolution). */
  action: "SUBMITTED" | BugReportStatus | "FEEDBACK";
  at: string; // ISO
  byUid: string;
  byName: string;
  remark?: string;
}

export interface BugReport {
  id: string;
  title: string;
  description: string;
  /** The page the problem happened on (captured automatically, editable). */
  url: string;
  screenshotUrl: string;
  status: BugReportStatus;
  // Who raised it - taken from the session, never typed.
  reporterUid: string;
  reporterName: string;
  reporterEmail: string;
  reporterRole: string;
  /** Regd. No (student) or Employee ID (faculty / staff), looked up from their records; empty when none is on file. */
  reporterIdLabel: string;
  reporterIdNumber: string;
  collegeId: string;
  collegeName: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  resolvedAt?: string;
  /** The Super Admin's reply when marking it Resolved: how it was resolved (required since 30/12/2026; older reports have none). */
  resolution?: BugReportResolution;
  /** The reporter's feedback on the latest resolution. Cleared when the report is resolved again (kept in history). */
  feedback?: BugReportFeedback;
  history: BugReportHistoryEntry[];
}

export interface BugReportResolution {
  reply: string;
  at: string; // ISO
  byUid: string;
  byName: string;
}

export interface BugReportFeedback {
  /** Did the fix work? "No" reopens the report (In Progress). */
  fixed: boolean;
  /** How the problem was handled, 1 (poor) to 5 (excellent). */
  rating: number;
  comment?: string;
  at: string; // ISO
}

export const FEEDBACK_RATING_LABELS: Record<number, string> = { 1: "Poor", 2: "Fair", 3: "Good", 4: "Very Good", 5: "Excellent" };
