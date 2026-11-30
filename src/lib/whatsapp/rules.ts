// Automatic WhatsApp messages to parents - pure rules (no Firestore, no network; unit-tested in rules.test.ts).
// Templates are group-wide (one Treeex account): systemSettings/whatsapp, set by the Super Admin, each with the
// ORDER of its variables so an already-approved template is used exactly as registered. Each college's College
// Admin switches each message on and sets when it goes (colleges/{c}/settings/whatsappMessages).

import { normalizeStudentMobile } from "@/lib/students/studentMobile";

export const MESSAGE_KINDS = ["ABSENT_TODAY", "LOW_ATTENDANCE"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const KIND_LABEL: Record<MessageKind, string> = { ABSENT_TODAY: "Student Absent Today", LOW_ATTENDANCE: "Low Attendance" };

/** The values a template's variables can be filled with, per message. */
export const VARIABLE_KEYS: Record<MessageKind, { key: string; label: string; sample: string }[]> = {
  ABSENT_TODAY: [
    { key: "studentName", label: "Student name", sample: "K. Anjali" },
    { key: "regdNo", label: "Regd. No", sample: "26BV1A01001" },
    { key: "date", label: "Date (DD/MM/YYYY)", sample: "29/11/2026" },
    { key: "absentPeriods", label: "Periods absent (\"3 of 7\")", sample: "3 of 7" },
    { key: "absentSubjects", label: "Subjects missed", sample: "Physics, Mathematics-I" },
    { key: "section", label: "Class / section", sample: "CSE-A" },
    { key: "collegeName", label: "College name", sample: "Vishnu Institute" },
  ],
  LOW_ATTENDANCE: [
    { key: "studentName", label: "Student name", sample: "K. Anjali" },
    { key: "regdNo", label: "Regd. No", sample: "26BV1A01001" },
    { key: "percentage", label: "Attendance % (\"68.4%\")", sample: "68.4%" },
    { key: "asOf", label: "As on date (DD/MM/YYYY)", sample: "29/11/2026" },
    { key: "classesHeld", label: "Classes held", sample: "180" },
    { key: "classesAttended", label: "Classes attended", sample: "123" },
    { key: "threshold", label: "Required % (\"75%\")", sample: "75%" },
    { key: "section", label: "Class / section", sample: "CSE-A" },
    { key: "collegeName", label: "College name", sample: "Vishnu Institute" },
  ],
};

export interface TemplateSetting { template: string; languageCode: string; variables: string[] }
export type TemplateSettings = Partial<Record<MessageKind, TemplateSetting>>;

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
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
    value[kind] = { template, languageCode, variables };
  }
  return { ok: true, value };
}

export type Recipients = "PARENT" | "PARENT_AND_STUDENT";
export interface KindSetting { enabled: boolean; time: string; day?: number; minAbsentPeriods?: number; threshold?: number; lastRunDate?: string }
export interface CollegeWhatsappSettings { recipients: Recipients; ABSENT_TODAY: KindSetting; LOW_ATTENDANCE: KindSetting }

export const DEFAULT_COLLEGE_SETTINGS: CollegeWhatsappSettings = {
  recipients: "PARENT",
  ABSENT_TODAY: { enabled: false, time: "16:30", minAbsentPeriods: 1 },
  LOW_ATTENDANCE: { enabled: false, time: "10:00", day: 1, threshold: 75 },
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const int = (v: unknown) => (typeof v === "number" ? v : Number(v));

/** A college's settings as stored, read safely (missing / bad values fall back to the defaults). */
export function readCollegeSettings(raw: unknown): CollegeWhatsappSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | string | undefined>;
  const kind = (k: MessageKind): KindSetting => {
    const d = DEFAULT_COLLEGE_SETTINGS[k];
    const s = (r[k] && typeof r[k] === "object" ? r[k] : {}) as Record<string, unknown>;
    return {
      enabled: s.enabled === true,
      time: typeof s.time === "string" && HHMM.test(s.time) ? s.time : d.time,
      ...(k === "ABSENT_TODAY" ? { minAbsentPeriods: Number.isInteger(int(s.minAbsentPeriods)) && int(s.minAbsentPeriods) >= 1 && int(s.minAbsentPeriods) <= 12 ? int(s.minAbsentPeriods) : d.minAbsentPeriods } : {}),
      ...(k === "LOW_ATTENDANCE" ? {
        day: Number.isInteger(int(s.day)) && int(s.day) >= 0 && int(s.day) <= 6 ? int(s.day) : d.day,
        threshold: Number.isFinite(int(s.threshold)) && int(s.threshold) >= 40 && int(s.threshold) <= 95 ? int(s.threshold) : d.threshold,
      } : {}),
      ...(typeof s.lastRunDate === "string" ? { lastRunDate: s.lastRunDate } : {}),
    };
  };
  return { recipients: r.recipients === "PARENT_AND_STUDENT" ? "PARENT_AND_STUDENT" : "PARENT", ABSENT_TODAY: kind("ABSENT_TODAY"), LOW_ATTENDANCE: kind("LOW_ATTENDANCE") };
}

/** What the College Admin sends, checked (lastRunDate is never taken from the browser). */
export function cleanCollegeSettings(raw: unknown): { ok: true; value: Omit<CollegeWhatsappSettings, "ABSENT_TODAY" | "LOW_ATTENDANCE"> & Record<MessageKind, Omit<KindSetting, "lastRunDate">> } | { ok: false; error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  for (const k of MESSAGE_KINDS) {
    const s = r[k] ?? {};
    if (typeof s.time !== "string" || !HHMM.test(s.time)) return { ok: false, error: `${KIND_LABEL[k]}: enter the time as HH:MM.` };
  }
  const a = r.ABSENT_TODAY ?? {}, l = r.LOW_ATTENDANCE ?? {};
  if (!Number.isInteger(int(a.minAbsentPeriods)) || int(a.minAbsentPeriods) < 1 || int(a.minAbsentPeriods) > 12) return { ok: false, error: "Student Absent Today: periods absent must be a whole number from 1 to 12." };
  if (!Number.isInteger(int(l.day)) || int(l.day) < 0 || int(l.day) > 6) return { ok: false, error: "Low Attendance: select the day of the week." };
  if (!Number.isFinite(int(l.threshold)) || int(l.threshold) < 40 || int(l.threshold) > 95) return { ok: false, error: "Low Attendance: the required percentage must be from 40 to 95." };
  return {
    ok: true,
    value: {
      recipients: (raw as { recipients?: unknown }).recipients === "PARENT_AND_STUDENT" ? "PARENT_AND_STUDENT" : "PARENT",
      ABSENT_TODAY: { enabled: a.enabled === true, time: String(a.time), minAbsentPeriods: int(a.minAbsentPeriods) },
      LOW_ATTENDANCE: { enabled: l.enabled === true, time: String(l.time), day: int(l.day), threshold: int(l.threshold) },
    },
  };
}

/** Is this message due now? On, the time reached (IST), not sent today, and (weekly) today is its day. */
export function dueNow(kind: MessageKind, s: KindSetting, now: { date: string; time: string; weekday: number }): boolean {
  if (!s.enabled || s.lastRunDate === now.date || now.time < s.time) return false;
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
 * absent and not counted as held), and the subjects missed. Only students absent for at least `minAbsent` periods.
 */
export function absentToday(sessions: AbsentSession[], minAbsent: number): Map<string, { held: number; absent: number; subjects: string[] }> {
  const per = new Map<string, { held: number; absent: number; subjects: string[] }>();
  for (const s of sessions) for (const e of s.entries ?? []) {
    if (!e.studentId || e.status == null || e.status === "ON_DUTY") continue;
    const p = per.get(e.studentId) ?? { held: 0, absent: 0, subjects: [] };
    p.held += 1;
    if (e.status === "ABSENT") { p.absent += 1; if (s.subjectName && !p.subjects.includes(s.subjectName)) p.subjects.push(s.subjectName); }
    per.set(e.studentId, p);
  }
  for (const [id, p] of per) if (p.absent < Math.max(1, minAbsent)) per.delete(id);
  return per;
}

/** The template's variables, in the order the Super Admin set, from this message's values. */
export function buildVariables(order: string[], values: Record<string, string | number | null | undefined>): string[] {
  return order.map((k) => { const v = values[k]; return v == null || v === "" ? "-" : String(v); });
}

/** "29/11/2026" from "2026-11-29". */
export const dmyOf = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
