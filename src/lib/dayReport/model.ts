// The College Office Day Report: what happened in the college on one day, section by section.
// Pure helpers only (which audit action belongs to which section, and how an entry reads); the data is read in server.ts.

export type ActionSection = "CERTIFICATE_ACTIONS" | "PERMISSIONS" | "GATE_PASSES" | "STUDENT_CHANGES" | "LEAVE";

export interface ReportSection {
  key: string;
  title: string;
  /** One line under the title (a total, or what the section holds). */
  note?: string;
  headers: string[];
  rows: (string | number)[][];
}

export interface DayReport {
  date: string; // YYYY-MM-DD
  /** The headline figures shown as tiles. */
  summary: { label: string; value: string; /** Key of the section below that holds these entries. */ section: string }[];
  sections: ReportSection[];
  /** True when the day had more audit entries than one report reads; the listed ones are the earliest. */
  truncated: boolean;
}

/** Entries that are setup changes or are listed elsewhere in the report, so they stay out of the action lists. */
const LEFT_OUT = new Set(["CERTIFICATE_CONFIG_CHANGED", "CERTIFICATE_ISSUED", "CERTIFICATE_EXAM_CELL_ISSUED", "LEAVE_ROUTING_UPDATED", "STUDENT_PERMISSION_CONFIG_UPDATED"]);

const STUDENT_CHANGE =
  /^(STUDENT_(DETAILS_UPDATED|ROLL_CHANGED|SECTION_|PROMOTED|SEMESTER_PROMOTED|STATUS_CHANGED|DETAINED|GRADUATED|GRADUATION_UNDONE|REINSTATED|UNASSIGNED|PHOTO_UPDATED|LOGIN_CREATED|LOGIN_PASSWORD_RESET)|STUDENTS_|STUDENT_[A-Z_]*IMPORT)/;

/** The report section an audit action belongs to; null = not part of the Day Report. */
export function sectionOfAction(action: string): ActionSection | null {
  if (!action || LEFT_OUT.has(action)) return null;
  if (action.startsWith("CERTIFICATE_")) return "CERTIFICATE_ACTIONS";
  if (action.startsWith("STUDENT_PERMISSION_") || action.startsWith("ON_DUTY_")) return "PERMISSIONS";
  if (action.startsWith("GATE_PASS_")) return "GATE_PASSES";
  if (action.startsWith("LEAVE_")) return "LEAVE";
  if (STUDENT_CHANGE.test(action) && !action.startsWith("STUDENT_ATTENDANCE_")) return "STUDENT_CHANGES";
  return null;
}

const WORDS: Record<string, string> = { HOD: "HOD", OD: "OD", CL: "CL", LOP: "LOP", PO: "PO", CO: "CO", ID: "ID" };

/** "LEAVE_HOD_APPROVED" -> "HOD Approved" (the first word of the family, such as Leave, is dropped: the section already says it). */
export function actionLabel(action: string): string {
  const parts = action.split("_").filter(Boolean);
  const drop = parts[0] === "GATE" || parts[0] === "ON" ? 2 : parts[0] === "LEAVE" || parts[0] === "CERTIFICATE" ? 1 : 0;
  const body = parts.length > drop ? parts.slice(drop) : parts;
  return body.map((w) => WORDS[w] ?? w.charAt(0) + w.slice(1).toLowerCase()).join(" ");
}

function keyLabel(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const SKIP_KEY = /(^|[a-z])(Id|Uid|Ids|Uids)$|^(id|uid|collegeId|timestamp)$/;

/** The readable part of an audit entry's details: plain values only, no ids, "Roll Number: 26BV1A0001; Amount: 5000". */
export function detailText(details: Record<string, unknown> | undefined, max = 220): string {
  if (!details) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (SKIP_KEY.test(key) || value === null || value === undefined || value === "") continue;
    let text = "";
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") text = String(value);
    else if (Array.isArray(value) && value.every((v) => typeof v === "string" || typeof v === "number")) text = value.join(", ");
    if (text) parts.push(`${keyLabel(key)}: ${text}`);
  }
  const joined = parts.join("; ");
  return joined.length > max ? `${joined.slice(0, max - 1)}…` : joined;
}

/** "02:35 PM" in IST for a stored instant. */
export function istClock(date: Date): string {
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();
}

export const ACTION_SECTIONS: { key: ActionSection; title: string; note: string }[] = [
  { key: "CERTIFICATE_ACTIONS", title: "Certificate Approvals and Other Actions", note: "Requests submitted, approved, returned, rejected or revoked on this day." },
  { key: "PERMISSIONS", title: "Student Permissions (On Duty)", note: "Permissions requested, approved, rejected, revoked or verified on this day." },
  { key: "GATE_PASSES", title: "Gate Passes", note: "Day-scholar gate passes requested, approved or closed on this day." },
  { key: "STUDENT_CHANGES", title: "Student Detail Changes", note: "Details, section, status, promotion and login changes made on this day." },
  { key: "LEAVE", title: "Faculty and Staff Leave", note: "Leave applied, approved, rejected, cancelled or revoked on this day." },
];
