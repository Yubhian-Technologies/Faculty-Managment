// HOD > WhatsApp Notifications: Student Attendance & Mid Marks to parents, sent ON DEMAND by the HOD (never on a
// schedule). Pure rules - no Firestore, no network - unit-tested in midReport.test.ts. The server side is
// midReportServer.ts; the Treeex client is treeex.ts (documented endpoints only).

import { PERMANENT_WA_ERRORS } from "./treeex";

// Each college's template (id, channel, name, language, header / body / footer) is the Super Admin's setting:
// lib/whatsapp/midReportConfig.ts. Only the 8 values and their order live here.

export interface SubjectMark { name: string; code?: string; total: number | null; outOf: number; absent: boolean }

/**
 * {{8}}: every subject on ONE line - WhatsApp refuses a template parameter with a new-line or a tab (Meta 132000, a
 * permanent failure), so "Physics: 36/50 | English: 44/50". AB for absent. Over `max` characters, subjects are
 * written by their code instead of their name.
 */
export function subjectMarksLine(marks: SubjectMark[], max = 1000): string {
  if (!marks.length) return "-";
  const mark = (m: SubjectMark) => (m.absent ? "AB" : m.total == null ? "-" : `${fmt(m.total)}/${fmt(m.outOf)}`);
  const line = (name: (m: SubjectMark) => string) => marks.map((m) => `${name(m)}: ${mark(m)}`).join(" | ");
  const full = line((m) => clean(m.name));
  if (full.length <= max) return full;
  // Too long: long names are cut (with "...") to an even share, then subject codes, then the line itself.
  const fixed = line(() => "").length;
  const share = Math.floor((max - fixed) / marks.length);
  if (share >= 12) {
    const cut = line((m) => { const n = clean(m.name); return n.length <= share ? n : `${n.slice(0, share - 3).trimEnd()}...`; });
    if (cut.length <= max) return cut;
  }
  const codes = line((m) => clean(m.code || m.name));
  return codes.length <= max ? codes : codes.slice(0, max);
}

/** WhatsApp's limit for a template body with its values filled in (Meta error 132005 above it). */
export const WA_BODY_LIMIT = 1024;

/**
 * The values of one student, fitted so the approved body with them filled in stays within WhatsApp's 1,024
 * characters: only the subject-wise marks line gives way (names cut, then codes). `body` = the approved text.
 */
export function fitMidReportVariables(body: string, keys: readonly string[], vars: string[], marks: SubjectMark[], limit = WA_BODY_LIMIT): string[] {
  if (!body) return vars;
  const filled = (v: string[]) => body.replace(/\{\{(\d{1,2})\}\}/g, (_, n: string) => v[Number(n) - 1] ?? "").length;
  const total = filled(vars);
  const i = keys.indexOf("subjectMarks");
  if (total <= limit || i < 0) return vars;
  const uses = (body.match(new RegExp(`\\{\\{${i + 1}\\}\\}`, "g")) ?? []).length || 1;
  const room = Math.floor((limit - (total - vars[i].length * uses)) / uses);
  const out = [...vars];
  out[i] = subjectMarksLine(marks, Math.max(10, room));
  return out;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** No new-lines, tabs or 4+ spaces in a template parameter (WhatsApp rule); never empty. */
export const clean = (v: unknown) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim() || "-";

/** A programme's usual short form ("Bachelor of Technology" -> "B.Tech"); a name not listed stays as it is. */
export function degreeShort(name: string | undefined): string {
  const n = String(name ?? "").trim();
  const key = n.toLowerCase().replace(/[^a-z]/g, "");
  const known: Record<string, string> = {
    bacheloroftechnology: "B.Tech", btech: "B.Tech", masteroftechnology: "M.Tech", mtech: "M.Tech",
    bachelorofengineering: "B.E", masterofbusinessadministration: "MBA", mba: "MBA",
    masterofcomputerapplications: "MCA", mca: "MCA", bachelorofcomputerapplications: "BCA", bca: "BCA",
    bachelorofpharmacy: "B.Pharm", bpharm: "B.Pharm", bpharmacy: "B.Pharm", masterofpharmacy: "M.Pharm", mpharm: "M.Pharm",
    doctorofpharmacy: "Pharm.D", pharmd: "Pharm.D", bachelorofscience: "B.Sc", bsc: "B.Sc", masterofscience: "M.Sc", msc: "M.Sc",
    bachelorofcommerce: "B.Com", bcom: "B.Com", bachelorofarts: "B.A", bachelorofbusinessadministration: "BBA", bba: "BBA",
  };
  return known[key] ?? n;
}

/** "I B.Tech-I Sem.- CSE-A": year of study, the programme's short form, the semester of that year, the section. */
export function classSectionOf(year: number | undefined, courseName: string | undefined, semester: number | undefined, sectionName: string | undefined): string {
  if (!year) return clean(sectionName);
  const semInYear = semester ? ((semester - 1) % 2) + 1 : 0;
  const head = [ROMAN[year] ?? String(year), degreeShort(courseName)].filter(Boolean).join(" ");
  return clean(`${head}${semInYear ? `-${ROMAN[semInYear]} Sem.` : ""}${sectionName ? `- ${sectionName}` : ""}`);
}

/** The college's attendance bands: below 65% shortage, 65% up to (not incl.) 75% condonation, 75% and above good. */
export function attendanceStatusOf(percent: number | null): string {
  const p = percent ?? 0;
  if (p >= 75) return "Good Attendance";
  if (p >= 65) return "Attendance under Condonation";
  return "Shortage of Attendance";
}

/** Every subject's Mid marks added up, out of every subject's paper marks ("123/150"); absent = 0. */
export function midTotalOf(marks: SubjectMark[]): string {
  if (!marks.length) return "-";
  const got = marks.reduce((n, m) => n + (m.absent || m.total == null ? 0 : m.total), 0);
  const max = marks.reduce((n, m) => n + m.outOf, 0);
  return `${fmt(got)}/${fmt(max)}`;
}

/** A staff mobile as 10 digits ("+91 98765-43210" -> "9876543210"); other text as typed, "-" when none. */
export const mobile10 = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : clean(d || v);
};

/** "29/11/2026" from "2026-11-29". */
export const dmyOf = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);

/**
 * Every value a college's template may use. The Super Admin picks, per college, what fills {{1}}, {{2}} ...
 * (`MidReportConfig.variables`); the default is the first 8 in this order (the VWU template).
 */
export const MID_REPORT_VALUES = [
  { key: "studentName", label: "Student name", sample: "K. Anjali" },
  { key: "rollNumber", label: "Regd. No", sample: "26BV1A05A1" },
  { key: "reportDate", label: "Date (as on)", sample: "04/12/2026" },
  { key: "held", label: "Classes held", sample: "198" },
  { key: "attended", label: "Classes attended", sample: "166" },
  { key: "percent", label: "Aggregate attendance % (number)", sample: "83.84" },
  { key: "attendanceStatus", label: "Attendance status (Good / condonation / shortage)", sample: "Good Attendance" },
  { key: "midLabel", label: "Mid (MID-1 / MID-2)", sample: "MID-1" },
  { key: "subjectMarks", label: "Subject-wise Mid marks (one line)", sample: "Linear Algebra for AI: 43/50 | Physics for AI: 36/50 | English for Skill Enhancement: 44/50" },
  { key: "midTotal", label: "Mid marks total (all subjects)", sample: "123/150" },
  { key: "classInCharge", label: "Class in-charge name", sample: "Mrs. K. Kiranmai Devi" },
  { key: "classInChargeMobile", label: "Class in-charge mobile", sample: "9876543210" },
  { key: "hodName", label: "HOD name (who sends it)", sample: "Dr. J. Kadali" },
  { key: "hodMobile", label: "HOD mobile (who sends it)", sample: "9123456780" },
  { key: "section", label: "Section", sample: "CSE-A" },
  { key: "branch", label: "Branch (department)", sample: "Computer Science and Engineering" },
  { key: "yearSemester", label: "Year and semester", sample: "I Year, Semester I" },
  { key: "classSection", label: "Class (I B.Tech-I Sem.- CSE-A)", sample: "I B.Tech-I Sem.- CSE-A" },
  { key: "academicYear", label: "Academic year", sample: "2026-27" },
  { key: "collegeName", label: "College name", sample: "Vishnu Women's University" },
] as const;
export type MidReportValueKey = (typeof MID_REPORT_VALUES)[number]["key"];
export const MID_REPORT_VALUE_KEYS = MID_REPORT_VALUES.map((v) => v.key) as MidReportValueKey[];
export const DEFAULT_MID_REPORT_VARIABLES: MidReportValueKey[] = ["studentName", "rollNumber", "reportDate", "held", "attended", "percent", "midLabel", "subjectMarks"];
export const MAX_MID_REPORT_VARIABLES = 20;
export const midReportValueLabel = (k: string) => MID_REPORT_VALUES.find((v) => v.key === k)?.label ?? k;
/** The sample value of each picked key (the Super Admin's preview and test message). */
export const sampleMidReportVariables = (keys: readonly string[]) => keys.map((k) => MID_REPORT_VALUES.find((v) => v.key === k)?.sample ?? "-");

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

/** Every value of one student, cleaned (no new-lines - a WhatsApp rule); `keys` = the college's order. */
export function midReportVariables(v: {
  studentName: string; rollNumber: string; reportDate: string; held: number; attended: number; percent: number | null; midNumber: number; marks: SubjectMark[];
  classInCharge?: string; classInChargeMobile?: string; hodName?: string; hodMobile?: string; section?: string; sectionName?: string; courseName?: string; branch?: string; year?: number; semester?: number; academicYear?: string; collegeName?: string;
}, keys: readonly string[] = DEFAULT_MID_REPORT_VARIABLES): string[] {
  const semInYear = v.semester ? ((v.semester - 1) % 2) + 1 : 0;
  const all: Record<MidReportValueKey, string> = {
    studentName: clean(v.studentName),
    rollNumber: clean(v.rollNumber),
    reportDate: dmyOf(v.reportDate),
    held: String(v.held),
    attended: String(v.attended),
    percent: v.percent == null ? "0.00" : v.percent.toFixed(2),
    attendanceStatus: attendanceStatusOf(v.percent),
    midLabel: `MID-${v.midNumber}`,
    subjectMarks: subjectMarksLine(v.marks),
    midTotal: midTotalOf(v.marks),
    classInCharge: clean(v.classInCharge),
    classInChargeMobile: mobile10(v.classInChargeMobile),
    hodName: clean(v.hodName),
    hodMobile: mobile10(v.hodMobile),
    section: clean(v.section),
    branch: clean(v.branch),
    yearSemester: v.year ? `${ROMAN[v.year] ?? v.year} Year${semInYear ? `, Semester ${ROMAN[semInYear]}` : ""}` : "-",
    classSection: classSectionOf(v.year, v.courseName, v.semester, v.sectionName),
    academicYear: clean(v.academicYear),
    collegeName: clean(v.collegeName),
  };
  return keys.map((k) => all[k as MidReportValueKey] ?? "-");
}

/** "98XXXXXX10" style mask for screens: never the full number outside the server. */
export const maskNumber = (e164: string | null) => (e164 ? `${e164.slice(0, 5)}XXXXX${e164.slice(-3)}` : "");

export type Ineligible = "NO_PARENT_NUMBER" | "MARKS_NOT_PUBLISHED" | "NO_MARKS" | "ALREADY_SENT" | "NO_ATTENDANCE";
export const INELIGIBLE_LABEL: Record<Ineligible, string> = {
  NO_PARENT_NUMBER: "No valid parent WhatsApp number",
  MARKS_NOT_PUBLISHED: "Mid marks not yet published for every subject",
  NO_MARKS: "No Mid marks for this student",
  ALREADY_SENT: "Already sent for this Mid",
  NO_ATTENDANCE: "No attendance in this semester yet",
};

/** Why a student can't be sent (empty = eligible). Every subject of the Mid must be published (frozen). */
export function ineligibleReasons(r: { to: string | null; expectedSubjects: number; publishedSubjects: number; hasMarks: boolean; alreadySent: boolean; held: number }): Ineligible[] {
  const out: Ineligible[] = [];
  if (!r.to) out.push("NO_PARENT_NUMBER");
  if (r.expectedSubjects === 0 || r.publishedSubjects < r.expectedSubjects) out.push("MARKS_NOT_PUBLISHED");
  else if (!r.hasMarks) out.push("NO_MARKS");
  if (r.held === 0) out.push("NO_ATTENDANCE");
  if (r.alreadySent) out.push("ALREADY_SENT");
  return out;
}

// ── Delivery ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type RecipientStatus = "QUEUED" | "SUBMITTED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
export const FINAL_STATUSES: RecipientStatus[] = ["DELIVERED", "READ", "FAILED"];

/** Treeex's message status (enqueued / sent / delivered / read / failed) as ours. */
export function fromTreeexStatus(s: string): RecipientStatus {
  switch (s) {
    case "sent": return "SENT";
    case "delivered": return "DELIVERED";
    case "read": return "READ";
    case "failed": return "FAILED";
    default: return "SUBMITTED";
  }
}

/** A failed message we may re-send through Treeex's retry (never a permanent WhatsApp error, never one Treeex marks not retryable). */
export function canRetry(r: { status: RecipientStatus; messageId?: string | null; errorCode?: string | null; isRetryable?: boolean | null }): boolean {
  if (r.status !== "FAILED" || !r.messageId) return false;
  if (r.errorCode && PERMANENT_WA_ERRORS.has(r.errorCode)) return false;
  return r.isRetryable !== false;
}

export type CampaignStatus = "READY" | "SENDING" | "SUBMITTED" | "PARTIALLY_DELIVERED" | "DELIVERED" | "FAILED" | "COMPLETED";
export interface CampaignCounts { total: number; queued: number; submitted: number; sent: number; delivered: number; read: number; failed: number; pending: number }

export function countRecipients(statuses: RecipientStatus[]): CampaignCounts {
  const c: CampaignCounts = { total: statuses.length, queued: 0, submitted: 0, sent: 0, delivered: 0, read: 0, failed: 0, pending: 0 };
  for (const s of statuses) {
    if (s === "QUEUED") c.queued++;
    else if (s === "SUBMITTED") c.submitted++;
    else if (s === "SENT") c.sent++;
    else if (s === "DELIVERED") c.delivered++;
    else if (s === "READ") c.read++;
    else if (s === "FAILED") c.failed++;
  }
  c.pending = c.queued + c.submitted + c.sent;
  return c;
}

/**
 * The campaign's state from its recipients: still queued -> SENDING (READY before any send); some only submitted /
 * sent -> SUBMITTED; nothing pending -> DELIVERED (all delivered / read), FAILED (none reached) or
 * PARTIALLY_DELIVERED. A 202 from Treeex is never counted as delivered.
 */
export function campaignStatus(c: CampaignCounts, anySent: boolean): CampaignStatus {
  if (c.total === 0) return "COMPLETED";
  if (c.queued > 0) return anySent ? "SENDING" : "READY";
  if (c.submitted + c.sent > 0) return "SUBMITTED";
  const reached = c.delivered + c.read;
  if (reached === c.total) return "DELIVERED";
  if (reached === 0) return "FAILED";
  return "PARTIALLY_DELIVERED";
}

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  READY: "Ready", SENDING: "Sending", SUBMITTED: "Submitted", PARTIALLY_DELIVERED: "Partially Delivered",
  DELIVERED: "Delivered", FAILED: "Failed", COMPLETED: "Completed",
};

/** The duplicate guard's id: one report per student per academic year, semester and Mid. */
export const claimId = (studentId: string, academicYear: string, semester: number, mid: number) =>
  `${studentId}__${academicYear.replace(/[^0-9A-Za-z-]/g, "-")}__s${semester}__m${mid}`;
