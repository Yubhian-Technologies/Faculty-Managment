// Automatic WhatsApp messages to parents - pure rules (no Firestore, no network; unit-tested in rules.test.ts).
// Templates are group-wide (one Treeex account): systemSettings/whatsapp, set by the Super Admin, each with the
// ORDER of its variables so an already-approved template is used exactly as registered. Each college's College
// Admin switches each message on and sets when it goes (colleges/{c}/settings/whatsappMessages).

import { normalizeStudentMobile } from "@/lib/students/studentMobile";

export const MESSAGE_KINDS = ["ABSENT_TODAY", "CONSECUTIVE_ABSENCE", "LOW_ATTENDANCE", "MONTHLY_STATEMENT"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

// ABSENT_TODAY / LOW_ATTENDANCE keep their ids (saved settings and runs), with the approved templates' names.
export const KIND_LABEL: Record<MessageKind, string> = {
  ABSENT_TODAY: "Period-wise Absence Alert",
  CONSECUTIVE_ABSENCE: "Consecutive Absence Alert",
  LOW_ATTENDANCE: "Weekly Low Attendance Alert",
  MONTHLY_STATEMENT: "Monthly Attendance Statement",
};

type VarKey = { key: string; label: string; sample: string };
const STUDENT: VarKey[] = [
  { key: "studentName", label: "Student name", sample: "K. Anjali" },
  { key: "regdNo", label: "Regd. No", sample: "26BV1A01001" },
  { key: "classLabel", label: "Year, Degree and Semester", sample: "I Year B.Tech, Semester I" },
  { key: "classShort", label: "Class, short (I B.Tech-I Sem.)", sample: "I B.Tech-I Sem." },
  { key: "classSection", label: "Class and section, short (I B.Tech-I Sem.- CSE-A)", sample: "I B.Tech-I Sem.- CSE-A" },
  { key: "section", label: "Section", sample: "CSE-A" },
];
const COLLEGE: VarKey = { key: "collegeName", label: "Institution name", sample: "Vishnu Women's University" };

/**
 * The values a template's variables can be filled with, per message. A value that sits beside a "%" in the
 * template is a plain number ("68.42"). No value ever holds a line break (WhatsApp refuses one in a parameter).
 */
export const VARIABLE_KEYS: Record<MessageKind, VarKey[]> = {
  ABSENT_TODAY: [
    ...STUDENT,
    { key: "absentCount", label: "Number of absent classes", sample: "3" },
    { key: "date", label: "Attendance date (DD/MM/YYYY)", sample: "29/11/2026" },
    { key: "absentPeriodList", label: "Absent periods with subjects", sample: "P2 - Physics, P3 - Chemistry, P5 - English" },
    COLLEGE,
    { key: "absentPeriods", label: "Periods absent (\"3 of 7\")", sample: "3 of 7" },
    { key: "absentSubjects", label: "Subjects missed", sample: "Physics, Mathematics-I" },
  ],
  CONSECUTIVE_ABSENCE: [
    ...STUDENT,
    { key: "consecutiveDays", label: "Consecutive days absent", sample: "3" },
    { key: "fromDate", label: "Start date (DD/MM/YYYY)", sample: "01/12/2026" },
    { key: "toDate", label: "End date (DD/MM/YYYY)", sample: "03/12/2026" },
    COLLEGE,
  ],
  LOW_ATTENDANCE: [
    ...STUDENT,
    { key: "percentNumber", label: "Semester attendance % (number)", sample: "68.42" },
    { key: "asOf", label: "As on date (DD/MM/YYYY)", sample: "29/11/2026" },
    { key: "thresholdNumber", label: "Minimum required % (number)", sample: "75" },
    COLLEGE,
    { key: "percentage", label: "Attendance % (\"68.4%\")", sample: "68.4%" },
    { key: "classesHeld", label: "Classes held", sample: "180" },
    { key: "classesAttended", label: "Classes attended", sample: "123" },
    { key: "threshold", label: "Required % (\"75%\")", sample: "75%" },
  ],
  MONTHLY_STATEMENT: [
    ...STUDENT,
    { key: "monthAttended", label: "Classes attended in the month", sample: "92" },
    { key: "monthHeld", label: "Classes conducted in the month", sample: "110" },
    { key: "monthLabel", label: "Month and year", sample: "November 2026" },
    { key: "monthPct", label: "Monthly attendance % (number)", sample: "83.64" },
    { key: "semesterPct", label: "Semester attendance % (number)", sample: "79.10" },
    COLLEGE,
  ],
};

/** The approved templates (VWU, Utility) as registered - the Super Admin's starting point for each message. */
export const DEFAULT_TEMPLATES: Record<MessageKind, { template: string; languageCode: string; variables: string[] }> = {
  ABSENT_TODAY: { template: "period_wise_absence_alert", languageCode: "en", variables: ["studentName", "regdNo", "classLabel", "section", "absentCount", "date", "absentPeriodList", "collegeName"] },
  CONSECUTIVE_ABSENCE: { template: "consecutive_absence_alert", languageCode: "en", variables: ["studentName", "regdNo", "classLabel", "section", "consecutiveDays", "fromDate", "toDate", "collegeName"] },
  LOW_ATTENDANCE: { template: "weekly_low_attendance_alert", languageCode: "en", variables: ["studentName", "regdNo", "classLabel", "section", "percentNumber", "asOf", "thresholdNumber", "collegeName"] },
  MONTHLY_STATEMENT: { template: "monthly_attendance_statement", languageCode: "en", variables: ["studentName", "regdNo", "classLabel", "section", "monthAttended", "monthHeld", "monthLabel", "monthPct", "semesterPct", "collegeName"] },
};

/** One message's approved template. Per college (colleges/{c}/settings/whatsappTemplates), else the group default
 *  (systemSettings/whatsapp). `templateId` (Treeex UUID) is what is sent when set - no name lookup in the workspace;
 *  `channelId` is used by the test send (a bulk send goes out from the workspace's active number); header / body /
 *  footer are the approved text, for the preview only (WhatsApp sends its approved copy). */
export interface TemplateSetting {
  template: string; languageCode: string; variables: string[];
  templateId?: string; channelId?: string; header?: string; body?: string; footer?: string;
}
export type TemplateSettings = Partial<Record<MessageKind, TemplateSetting>>;

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The approved text with values filled in (the preview). */
export function renderTemplateBody(body: string, vars: string[]): string {
  return body.replace(/\{\{(\d{1,2})\}\}/g, (_, n: string) => vars[Number(n) - 1] ?? `{{${n}}}`);
}

/** The approved Period-wise Absence Alert text as registered (VWU) - "Use Approved VWU Template" fills it. */
export const VWU_TEMPLATE_TEXT: Partial<Record<MessageKind, { template: string; header: string; body: string; footer: string }>> = {
  ABSENT_TODAY: {
    template: "period_wise_absence_alert_v1",
    header: "Daily Attendance Alert",
    footer: "This is an automated message.",
    body: "Dear Parent,\n\nThis is to inform you that your ward {{1}} (Regd. No: {{2}}), {{3}}, Section {{4}}, was absent for {{5}} class(es) on {{6}}.\n\nAbsent periods: {{7}}\n\nKindly ensure your ward attends classes regularly. For any queries, please contact the class in-charge.\n\nRegards,\n{{8}}\n\nThank you.",
  },
};
/** VIT's approved Period-wise Absence Alert (same text as VWU's, signed with the college name). The Channel ID is VIT's own
 *  and is entered by the Super Admin - "Use Approved VIT Template" keeps whatever is already in that box. */
export const VIT_TEMPLATE_TEXT: Partial<Record<MessageKind, { template: string; templateId: string; header: string; body: string; footer: string }>> = {
  ABSENT_TODAY: {
    template: "period_wise_absence_alert_vit",
    templateId: "207f1366-b101-4680-903c-22e905000496",
    header: "",
    footer: "",
    body: "Dear Parent,\n\nThis is to inform you that your ward {{1}} (Regd. No: {{2}}), {{3}}, Section {{4}}, was absent for {{5}} class(es) on {{6}}.\n\nAbsent periods: {{7}}\n\nKindly ensure your ward attends classes regularly. For any queries, please contact the class in-charge.\n\nRegards,\n{{8}}\n\nThank you.",
  },
};
const LANGUAGE = /^[a-z]{2,3}(_[A-Z]{2})?$/;

/** The Super Admin's template list, checked. Returns the problem, or the cleaned value. */
export function cleanTemplates(raw: unknown): { ok: true; value: TemplateSettings } | { ok: false; error: string } {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const value: TemplateSettings = {};
  for (const kind of MESSAGE_KINDS) {
    const t = src[kind] as { template?: unknown; languageCode?: unknown; variables?: unknown } | undefined;
    if (!t || !String(t.template ?? "").trim()) continue;
    const template = String(t.template).trim();
    if (!TEMPLATE_NAME.test(template)) return { ok: false, error: `${KIND_LABEL[kind]}: enter the template name exactly as approved (small letters, numbers and _).` };
    const languageCode = String(t.languageCode ?? "en").trim() || "en";
    if (!LANGUAGE.test(languageCode)) return { ok: false, error: `${KIND_LABEL[kind]}: enter a language code such as en or en_US.` };
    const allowed = new Set(VARIABLE_KEYS[kind].map((v) => v.key));
    const variables = Array.isArray(t.variables) ? t.variables.map(String) : [];
    const bad = variables.find((v) => !allowed.has(v));
    if (bad) return { ok: false, error: `${KIND_LABEL[kind]}: "${bad}" is not a value this message can fill.` };
    if (variables.length > 10) return { ok: false, error: `${KIND_LABEL[kind]}: at most 10 variables.` };
    const opt = (k: string, max: number) => String((t as Record<string, unknown>)[k] ?? "").trim().slice(0, max);
    const templateId = opt("templateId", 64).toLowerCase();
    const channelId = opt("channelId", 64).toLowerCase();
    if (templateId && !UUID.test(templateId)) return { ok: false, error: `${KIND_LABEL[kind]}: the Template ID must be the template's UUID from Treeex (Templates).` };
    if (channelId && !UUID.test(channelId)) return { ok: false, error: `${KIND_LABEL[kind]}: the Channel ID must be the channel's UUID from Treeex (Channels).` };
    const header = opt("header", 60);
    const footer = opt("footer", 60);
    const body = String((t as Record<string, unknown>).body ?? "").replace(/\r\n/g, "\n").trim().slice(0, 1024);
    if (body) {
      const n = variables.length;
      const used = Math.max(0, ...[...body.matchAll(/\{\{(\d{1,2})\}\}/g)].map((m) => Number(m[1])));
      if (used > n) return { ok: false, error: `${KIND_LABEL[kind]}: the message text uses up to {{${used}}}, but only ${n} value${n === 1 ? " is" : "s are"} chosen.` };
      const missing = Array.from({ length: n }, (_, i) => i + 1).filter((i) => !body.includes(`{{${i}}}`));
      if (missing.length) return { ok: false, error: `${KIND_LABEL[kind]}: the message text must contain {{1}} to {{${n}}} as approved - missing ${missing.map((i) => `{{${i}}}`).join(", ")}.` };
    }
    value[kind] = {
      template, languageCode, variables,
      ...(templateId ? { templateId } : {}), ...(channelId ? { channelId } : {}),
      ...(header ? { header } : {}), ...(body ? { body } : {}), ...(footer ? { footer } : {}),
    };
  }
  return { ok: true, value };
}

export type Recipients = "PARENT" | "PARENT_AND_STUDENT";
export interface KindSetting {
  enabled: boolean; time: string;
  /** LOW_ATTENDANCE: weekday (0 = Sunday). */
  day?: number;
  /** ABSENT_TODAY: absent in at least this many periods. */
  minAbsentPeriods?: number;
  /** LOW_ATTENDANCE: the minimum %. */
  threshold?: number;
  /** CONSECUTIVE_ABSENCE: whole days absent in a row. */
  days?: number;
  /** MONTHLY_STATEMENT: day of the month it goes (for the previous month). */
  dayOfMonth?: number;
  /** Who it goes to: course names, years, departments (each empty = all). A student must match every list set. */
  audience?: Audience;
  lastRunDate?: string;
}

/** The College Admin's "Send To" for one message: Course (name), Year, Department - each empty = every one. */
export interface Audience { courses: string[]; years: number[]; departments: string[] }
export const EMPTY_AUDIENCE: Audience = { courses: [], years: [], departments: [] };

export function cleanAudience(raw: unknown): Audience {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter((x) => x && x.length <= 120))].slice(0, 60);
  const years = [...new Set((Array.isArray(r.years) ? r.years : []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 6))].sort();
  return { courses: strs(r.courses), years, departments: strs(r.departments) };
}

/** Is this student / section one the message goes to? `departments` = the student's department (and secondary one). */
export function inAudience(a: Audience | undefined, who: { course?: string | null; year?: number | null; departments: (string | null | undefined)[] }): boolean {
  if (!a) return true;
  const norm = (x: string | null | undefined) => (x ?? "").trim().toUpperCase().replace(/\s+/g, " ");
  if (a.courses.length && !a.courses.map(norm).includes(norm(who.course))) return false;
  if (a.years.length && !a.years.includes(Number(who.year))) return false;
  if (a.departments.length) {
    const want = new Set(a.departments.map(norm));
    if (!who.departments.some((d) => d && want.has(norm(d)))) return false;
  }
  return true;
}

/** "B.Tech · Years 1, 2 · CSE, ECE" - or "All students". */
export function audienceLabel(a: Audience | undefined): string {
  if (!a || (!a.courses.length && !a.years.length && !a.departments.length)) return "All students";
  return [a.courses.join(", "), a.years.length ? `Year ${a.years.join(", ")}` : "", a.departments.join(", ")].filter(Boolean).join(" · ");
}
export type CollegeWhatsappSettings = { recipients: Recipients } & Record<MessageKind, KindSetting>;

export const DEFAULT_COLLEGE_SETTINGS: CollegeWhatsappSettings = {
  recipients: "PARENT",
  ABSENT_TODAY: { enabled: false, time: "16:30", minAbsentPeriods: 1 },
  CONSECUTIVE_ABSENCE: { enabled: false, time: "17:00", days: 3 },
  LOW_ATTENDANCE: { enabled: false, time: "10:00", day: 1, threshold: 75 },
  MONTHLY_STATEMENT: { enabled: false, time: "10:00", dayOfMonth: 1 },
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const int = (v: unknown) => (typeof v === "number" ? v : Number(v));
const inRange = (v: unknown, lo: number, hi: number) => Number.isInteger(int(v)) && int(v) >= lo && int(v) <= hi;

/** A college's settings as stored, read safely (missing / bad values fall back to the defaults). */
export function readCollegeSettings(raw: unknown): CollegeWhatsappSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | string | undefined>;
  const kind = (k: MessageKind): KindSetting => {
    const d = DEFAULT_COLLEGE_SETTINGS[k];
    const s = (r[k] && typeof r[k] === "object" ? r[k] : {}) as Record<string, unknown>;
    return {
      enabled: s.enabled === true,
      time: typeof s.time === "string" && HHMM.test(s.time) ? s.time : d.time,
      ...(k === "ABSENT_TODAY" ? { minAbsentPeriods: inRange(s.minAbsentPeriods, 1, 12) ? int(s.minAbsentPeriods) : d.minAbsentPeriods } : {}),
      ...(k === "LOW_ATTENDANCE" ? {
        day: inRange(s.day, 0, 6) ? int(s.day) : d.day,
        threshold: Number.isFinite(int(s.threshold)) && int(s.threshold) >= 40 && int(s.threshold) <= 95 ? int(s.threshold) : d.threshold,
      } : {}),
      ...(k === "CONSECUTIVE_ABSENCE" ? { days: inRange(s.days, 2, 15) ? int(s.days) : d.days } : {}),
      ...(k === "MONTHLY_STATEMENT" ? { dayOfMonth: inRange(s.dayOfMonth, 1, 28) ? int(s.dayOfMonth) : d.dayOfMonth } : {}),
      audience: cleanAudience(s.audience),
      ...(typeof s.lastRunDate === "string" ? { lastRunDate: s.lastRunDate } : {}),
    };
  };
  return {
    recipients: r.recipients === "PARENT_AND_STUDENT" ? "PARENT_AND_STUDENT" : "PARENT",
    ...(Object.fromEntries(MESSAGE_KINDS.map((k) => [k, kind(k)])) as Record<MessageKind, KindSetting>),
  };
}

/** What the College Admin sends, checked (lastRunDate is never taken from the browser). */
export function cleanCollegeSettings(raw: unknown): { ok: true; value: { recipients: Recipients } & Record<MessageKind, Omit<KindSetting, "lastRunDate">> } | { ok: false; error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const a = r.ABSENT_TODAY ?? {}, l = r.LOW_ATTENDANCE ?? {};
  const c = (r.CONSECUTIVE_ABSENCE ?? { ...DEFAULT_COLLEGE_SETTINGS.CONSECUTIVE_ABSENCE }) as Record<string, unknown>;
  const m = (r.MONTHLY_STATEMENT ?? { ...DEFAULT_COLLEGE_SETTINGS.MONTHLY_STATEMENT }) as Record<string, unknown>;
  const all: Record<MessageKind, Record<string, unknown>> = { ABSENT_TODAY: a, CONSECUTIVE_ABSENCE: c, LOW_ATTENDANCE: l, MONTHLY_STATEMENT: m };
  for (const k of MESSAGE_KINDS) {
    const t = all[k].time;
    if (typeof t !== "string" || !HHMM.test(t)) return { ok: false, error: `${KIND_LABEL[k]}: enter the time as HH:MM.` };
  }
  if (!inRange(a.minAbsentPeriods, 1, 12)) return { ok: false, error: `${KIND_LABEL.ABSENT_TODAY}: periods absent must be a whole number from 1 to 12.` };
  if (!inRange(c.days, 2, 15)) return { ok: false, error: `${KIND_LABEL.CONSECUTIVE_ABSENCE}: days in a row must be a whole number from 2 to 15.` };
  if (!inRange(l.day, 0, 6)) return { ok: false, error: `${KIND_LABEL.LOW_ATTENDANCE}: select the day of the week.` };
  if (!Number.isFinite(int(l.threshold)) || int(l.threshold) < 40 || int(l.threshold) > 95) return { ok: false, error: `${KIND_LABEL.LOW_ATTENDANCE}: the required percentage must be from 40 to 95.` };
  if (!inRange(m.dayOfMonth, 1, 28)) return { ok: false, error: `${KIND_LABEL.MONTHLY_STATEMENT}: the day of the month must be from 1 to 28.` };
  return {
    ok: true,
    value: {
      recipients: (raw as { recipients?: unknown }).recipients === "PARENT_AND_STUDENT" ? "PARENT_AND_STUDENT" : "PARENT",
      ABSENT_TODAY: { enabled: a.enabled === true, time: String(a.time), minAbsentPeriods: int(a.minAbsentPeriods), audience: cleanAudience(a.audience) },
      CONSECUTIVE_ABSENCE: { enabled: c.enabled === true, time: String(c.time), days: int(c.days), audience: cleanAudience(c.audience) },
      LOW_ATTENDANCE: { enabled: l.enabled === true, time: String(l.time), day: int(l.day), threshold: int(l.threshold), audience: cleanAudience(l.audience) },
      MONTHLY_STATEMENT: { enabled: m.enabled === true, time: String(m.time), dayOfMonth: int(m.dayOfMonth), audience: cleanAudience(m.audience) },
    },
  };
}

/**
 * Is this message due now? On and its time reached (IST), and:
 *  - daily (absence, consecutive): not run today;
 *  - weekly (low attendance): today is its weekday, not run today;
 *  - monthly: on / after its day of the month, not run this month (a missed day still runs later that month).
 */
export function dueNow(kind: MessageKind, s: KindSetting, now: { date: string; time: string; weekday: number }): boolean {
  if (!s.enabled || now.time < s.time) return false;
  if (kind === "MONTHLY_STATEMENT") {
    if ((s.lastRunDate ?? "").slice(0, 7) === now.date.slice(0, 7)) return false;
    return Number(now.date.slice(8, 10)) >= (s.dayOfMonth ?? 1);
  }
  if (s.lastRunDate === now.date) return false;
  return kind !== "LOW_ATTENDANCE" || s.day === now.weekday;
}

/** "+91XXXXXXXXXX" for an Indian mobile number, else null. */
export function toE164(raw: unknown): string | null {
  const n = normalizeStudentMobile(raw);
  return /^[6-9]\d{9}$/.test(n) ? `+91${n}` : null;
}

export interface ContactFields { fatherContactNo?: unknown; motherContactNo?: unknown; guardianContact?: unknown; mobileNo?: unknown }

/** Who gets the message: the father's number, else the mother's, else the guardian's; plus the student's own when chosen. */
export function recipientNumbers(s: ContactFields, who: Recipients): string[] {
  const parent = [s.fatherContactNo, s.motherContactNo, s.guardianContact].map(toE164).find(Boolean) ?? null;
  const out = parent ? [parent] : [];
  if (who === "PARENT_AND_STUDENT") { const own = toE164(s.mobileNo); if (own && !out.includes(own)) out.push(own); }
  return out;
}

export interface AbsentEntry { studentId: string; status: string | null }
export interface AbsentSession { periodNumber?: number; subjectName?: string; entries: AbsentEntry[] }

/**
 * Today's absences per student from the day's SUBMITTED sessions: periods marked, periods absent (on duty is not
 * absent and not counted as held), the subjects missed, and each absent period ("P2 - Physics"). Only students absent
 * for at least `minAbsent` periods.
 */
export function absentToday(sessions: AbsentSession[], minAbsent: number): Map<string, { held: number; absent: number; subjects: string[]; periods: { n: number; subject: string }[] }> {
  const per = new Map<string, { held: number; absent: number; subjects: string[]; periods: { n: number; subject: string }[] }>();
  for (const s of sessions) for (const e of s.entries ?? []) {
    if (!e.studentId || e.status == null || e.status === "ON_DUTY") continue;
    const p = per.get(e.studentId) ?? { held: 0, absent: 0, subjects: [], periods: [] };
    p.held += 1;
    if (e.status === "ABSENT") {
      p.absent += 1;
      if (s.subjectName && !p.subjects.includes(s.subjectName)) p.subjects.push(s.subjectName);
      p.periods.push({ n: Number(s.periodNumber) || 0, subject: s.subjectName ?? "" });
    }
    per.set(e.studentId, p);
  }
  for (const [id, p] of per) if (p.absent < Math.max(1, minAbsent)) per.delete(id);
  for (const p of per.values()) p.periods.sort((x, y) => x.n - y.n);
  return per;
}

/** {{7}} of the period-wise alert, on ONE line: "P2 - Physics, P3 - Chemistry". */
export const absentPeriodLine = (periods: { n: number; subject: string }[]) =>
  periods.map((p) => [p.n ? `P${p.n}` : "", p.subject].filter(Boolean).join(" - ")).filter(Boolean).join(", ");

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
/** "I Year B.Tech, Semester II" - year of study, the programme, and the semester of that year when known. */
export function classLabelOf(year: number, courseName: string, semesterInYear?: number | null): string {
  const y = `${ROMAN[year] ?? year} Year`;
  return [`${y}${courseName ? ` ${courseName}` : ""}`, semesterInYear ? `Semester ${ROMAN[semesterInYear] ?? semesterInYear}` : ""].filter(Boolean).join(", ");
}

/** Short degree names by course code (Course Catalog code) or full name: BTECH / "Bachelor of Technology" -> "B.Tech". */
const DEGREE_SHORT: Record<string, string> = {
  BTECH: "B.Tech", MTECH: "M.Tech", BE: "B.E", ME: "M.E", MBA: "MBA", MCA: "MCA", BBA: "BBA", BCA: "BCA", BSC: "B.Sc", MSC: "M.Sc",
  BCOM: "B.Com", MCOM: "M.Com", BA: "B.A", MA: "M.A", BPHARM: "B.Pharm", MPHARM: "M.Pharm", PHARMD: "Pharm.D", BARCH: "B.Arch", PHD: "Ph.D", DIPLOMA: "Diploma",
};
const DEGREE_BY_NAME: Record<string, string> = {
  "BACHELOR OF TECHNOLOGY": "B.Tech", "MASTER OF TECHNOLOGY": "M.Tech", "BACHELOR OF ENGINEERING": "B.E", "MASTER OF ENGINEERING": "M.E",
  "MASTER OF BUSINESS ADMINISTRATION": "MBA", "MASTER OF COMPUTER APPLICATIONS": "MCA", "BACHELOR OF BUSINESS ADMINISTRATION": "BBA",
  "BACHELOR OF COMPUTER APPLICATIONS": "BCA", "BACHELOR OF SCIENCE": "B.Sc", "MASTER OF SCIENCE": "M.Sc", "BACHELOR OF COMMERCE": "B.Com",
  "MASTER OF COMMERCE": "M.Com", "BACHELOR OF PHARMACY": "B.Pharm", "MASTER OF PHARMACY": "M.Pharm", "DOCTOR OF PHARMACY": "Pharm.D",
};
export function degreeShort(code: string, name: string): string {
  const k = String(code ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  if (DEGREE_SHORT[k]) return DEGREE_SHORT[k];
  const byName = DEGREE_BY_NAME[String(name ?? "").trim().toUpperCase().replace(/\s+/g, " ")];
  return byName ?? (String(code ?? "").trim() || String(name ?? "").trim());
}
/** "I B.Tech-I Sem." - year of study, short degree, semester of that year when known. */
export function classShortOf(year: number, degree: string, semesterInYear?: number | null): string {
  const y = year ? `${ROMAN[year] ?? year}` : "";
  const base = [y, degree].filter(Boolean).join(" ");
  return semesterInYear ? `${base}-${ROMAN[semesterInYear] ?? semesterInYear} Sem.` : base;
}
/** "I B.Tech-I Sem.- CSE-A" (the college's own way of writing a class and section). */
export const classSectionOf = (short: string, section: string) => (section ? (short ? `${short}- ${section}` : section) : short);

/**
 * The student's current run of whole days absent, ending on the latest class day: `days` are the section's class
 * days (dates with posted classes) in date order, each with whether the student was marked and present in any period
 * (on duty counts as present). A day they weren't marked in is skipped (not joined yet, a lab batch day off ...);
 * any day present ends the run. Returns the run (0 when the latest marked day was present).
 */
export function absenceStreak(days: { date: string; marked: boolean; present: boolean }[]): { count: number; from: string | null; to: string | null } {
  let count = 0, from: string | null = null, to: string | null = null;
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if (!d.marked) continue;
    if (d.present) break;
    count++;
    from = d.date;
    to ??= d.date;
  }
  return { count, from, to };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The calendar month before `today` ("YYYY-MM-DD"): its first and last day and "November 2026". */
export function previousMonth(today: string): { from: string; to: string; label: string; key: string } {
  let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  if (m === 0) { m = 12; y -= 1; }
  const mm = String(m).padStart(2, "0");
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}`, label: `${MONTHS[m - 1]} ${y}`, key: `${y}-${mm}` };
}

/** A % as a plain number with 2 decimals ("68.42") - for templates that write the "%" themselves. */
export const pctNumber = (p: number | null | undefined) => (p == null ? "0.00" : p.toFixed(2));

/** The template's variables, in the order the Super Admin set, from this message's values - never a line break or tab
 *  (WhatsApp refuses them in a parameter), never empty. */
export function buildVariables(order: string[], values: Record<string, string | number | null | undefined>): string[] {
  return order.map((k) => {
    const v = values[k];
    const t = v == null ? "" : String(v).replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
    return t || "-";
  });
}

/** "29/11/2026" from "2026-11-29". */
export const dmyOf = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
