import type { Firestore } from "firebase-admin/firestore";
import { DEFAULT_MID_REPORT_VARIABLES, MAX_MID_REPORT_VARIABLES, MID_REPORT_VALUE_KEYS, midReportValueLabel, sampleMidReportVariables, type MidReportValueKey } from "./midReport";

// HOD WhatsApp Notifications (attendance + Mid marks) - each college's setup, set by the Super Admin (Settings >
// HOD WhatsApp Notifications): on / off, and the college's APPROVED Treeex template (id + name + language), the
// channel it sends from, and the template's header / body / footer text (shown to the HOD as the exact message - what
// WhatsApp sends is its approved copy). colleges/{c}/settings/whatsappMidReport (+ history). `variables` = what fills
// {{1}}, {{2}} ... in the college's approved order, picked from MID_REPORT_VALUES (lib/whatsapp/midReport.ts);
// missing = the original 8 (name, Regd. No, date, held, attended, %, MID-n, subject marks).

export interface MidReportConfig {
  enabled: boolean;
  templateName: string;
  templateId: string;
  channelId: string;
  languageCode: string;
  header: string;
  body: string;
  footer: string;
  /** What fills {{1}}, {{2}} ... in order (1-20 values). */
  variables: MidReportValueKey[];
  updatedAt?: string;
  updatedByName?: string;
}

/** The template approved for Vishnu Women's University - what "Use Approved VWU Template" fills in. */
export const VWU_APPROVED_TEMPLATE: Omit<MidReportConfig, "enabled" | "updatedAt" | "updatedByName"> = {
  templateName: "student_attendance_mid_marks",
  templateId: "67febc47-aef4-4536-9c83-78d413e4832c",
  channelId: "618e486b-7d85-442c-8b26-d654e9fc2564",
  languageCode: "en",
  header: "Student Academic Performance Report",
  footer: "Vishnu Women's University",
  variables: [...DEFAULT_MID_REPORT_VARIABLES],
  body: `Dear Parent,

This is the academic performance report of your ward {{1}} (Registration Number: {{2}}) for the current semester, as on {{3}}.

ATTENDANCE SUMMARY

Total Classes Held: {{4}}
Total Classes Attended: {{5}}
Aggregate Attendance: {{6}} percent

MID EXAMINATION MARKS – {{7}}

Subject-wise Marks:
{{8}}

Minimum required attendance is 75% across all subjects. Kindly review your ward's attendance and examination performance and encourage them to improve their academic progress.

For any queries, please contact the respective class coordinator.

Regards,
Vishnu Women's University`,
};

/** VIT's approved template (15 values: the VWU message plus the class, the Mid total, the status wording and the contacts).
 *  The Channel ID is VIT's own - the Super Admin types it; "Use Approved VIT Template" keeps what is in that box. */
export const VIT_APPROVED_TEMPLATE: Omit<MidReportConfig, "enabled" | "updatedAt" | "updatedByName"> = {
  templateName: "student_attendance_mid_marks_vit",
  templateId: "66d7776a-e02e-4166-8480-cfb342d0bc3d",
  channelId: "",
  languageCode: "en",
  header: "",
  footer: "",
  variables: ["studentName", "rollNumber", "classSection", "reportDate", "midLabel", "subjectMarks", "midTotal", "held", "attended", "percent", "attendanceStatus", "classInCharge", "classInChargeMobile", "hodName", "hodMobile"],
  body: `Dear Parent,

Please find below the academic progress report of your ward, {{1}} (Registration Number: {{2}}), studying {{3}} for the current semester as of {{4}}.

{{5}} EXAMINATION PERFORMANCE:
Subject-wise Marks:
{{6}}

Total Marks: {{7}}

ATTENDANCE SUMMARY:
Total Classes Held: {{8}}
Total Classes Attended: {{9}}
Aggregate Attendance: {{10}}% ({{11}})

Note on Attendance:
i) below 65% is a shortage of attendance, ii) 65% to 75% is under condonation & iii) 75% and above is good attendance.

Please monitor your ward's performance and encourage them to improve their academic performance.

For any queries, please contact:
Class In-charge: {{12}} (Mobile: {{13}}) (or)
HOD: {{14}} (Mobile: {{15}})

Regards,
Vishnu Institute of Technology.`,
};

export const EMPTY_MID_REPORT_CONFIG: MidReportConfig = { enabled: false, templateName: "", templateId: "", channelId: "", languageCode: "en", header: "", body: "", footer: "", variables: [...DEFAULT_MID_REPORT_VARIABLES] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const LANGUAGE = /^[a-z]{2,3}(_[A-Z]{2})?$/;

/** What the Super Admin saves, checked. Turning it ON needs every field; OFF keeps whatever was typed. */
export function cleanMidReportConfig(raw: unknown): { ok: true; value: Omit<MidReportConfig, "updatedAt" | "updatedByName"> } | { ok: false; error: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (k: string, max: number) => String(r[k] ?? "").trim().slice(0, max);
  const rawVars = Array.isArray(r.variables) ? r.variables.map(String) : [...DEFAULT_MID_REPORT_VARIABLES];
  const v = {
    enabled: r.enabled === true,
    templateName: s("templateName", 512),
    templateId: s("templateId", 64).toLowerCase(),
    channelId: s("channelId", 64).toLowerCase(),
    languageCode: s("languageCode", 10) || "en",
    header: s("header", 60),
    body: String(r.body ?? "").replace(/\r\n/g, "\n").trim().slice(0, 1024),
    footer: s("footer", 60),
    variables: rawVars as MidReportValueKey[],
  };
  if (!rawVars.length || rawVars.length > MAX_MID_REPORT_VARIABLES) return { ok: false, error: `Choose between 1 and ${MAX_MID_REPORT_VARIABLES} values.` };
  const blank = rawVars.findIndex((k) => !MID_REPORT_VALUE_KEYS.includes(k as MidReportValueKey));
  if (blank >= 0) return { ok: false, error: `Choose what fills {{${blank + 1}}}.` };
  const touched = v.enabled || v.templateName || v.templateId || v.channelId;
  if (!touched) return { ok: true, value: v };
  if (v.templateName && !TEMPLATE_NAME.test(v.templateName)) return { ok: false, error: "Enter the template name exactly as approved (small letters, numbers and _)." };
  if (v.templateId && !UUID.test(v.templateId)) return { ok: false, error: "The Template ID must be the template's UUID from Treeex (for example 67febc47-aef4-4536-9c83-78d413e4832c)." };
  if (v.channelId && !UUID.test(v.channelId)) return { ok: false, error: "The Channel ID must be the channel's UUID from Treeex." };
  if (!LANGUAGE.test(v.languageCode)) return { ok: false, error: "Enter a language code such as en or en_US." };
  if (v.body) {
    const n = rawVars.length;
    const used = bodyVariableCount(v.body);
    if (used > n) return { ok: false, error: `The message text uses up to {{${used}}}, but only ${n} value${n === 1 ? " is" : "s are"} chosen. Add a value for each of {{${n + 1}}} to {{${used}}}.` };
    const missing = Array.from({ length: n }, (_, i) => i + 1).filter((i) => !v.body.includes(`{{${i}}}`));
    if (missing.length) return { ok: false, error: `The message text must contain {{1}} to {{${n}}} as approved - missing ${missing.map((i) => `{{${i}}}`).join(", ")}.` };
  }
  if (v.enabled) {
    if (!v.templateName || !v.templateId || !v.channelId) return { ok: false, error: "To switch it on, enter the template name, Template ID and Channel ID." };
    if (!v.body) return { ok: false, error: `To switch it on, enter the approved message text (with {{1}} to {{${rawVars.length}}}).` };
  }
  return { ok: true, value: v };
}

/** The highest {{n}} in a message text (0 = none). */
export function bodyVariableCount(body: string): number {
  return Math.max(0, ...[...body.matchAll(/\{\{(\d{1,2})\}\}/g)].map((m) => Number(m[1])));
}

/** The college's setting as stored, read safely. */
export function readMidReportConfig(raw: unknown): MidReportConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  return {
    enabled: r.enabled === true, templateName: str("templateName"), templateId: str("templateId"), channelId: str("channelId"),
    languageCode: str("languageCode") || "en", header: str("header"), body: str("body"), footer: str("footer"),
    variables: Array.isArray(r.variables) && r.variables.length ? (r.variables.map(String).filter((k) => MID_REPORT_VALUE_KEYS.includes(k as MidReportValueKey)) as MidReportValueKey[]) : [...DEFAULT_MID_REPORT_VARIABLES],
    ...(str("updatedAt") ? { updatedAt: str("updatedAt") } : {}), ...(str("updatedByName") ? { updatedByName: str("updatedByName") } : {}),
  };
}

/** On for HODs: switched on AND complete (an incomplete setting never sends). */
export const midReportIsOn = (c: MidReportConfig) => c.enabled && !!c.templateId && !!c.channelId && !!c.templateName && !!c.body;

export const midReportConfigRef = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("settings").doc("whatsappMidReport");

const cache = new Map<string, { at: number; value: Promise<MidReportConfig> }>();
/** The college's setting (60 s per server instance; `fresh` skips the cache - used right after a save). */
export function loadMidReportConfig(db: Firestore, collegeId: string, fresh = false): Promise<MidReportConfig> {
  const hit = cache.get(collegeId);
  if (!fresh && hit && Date.now() - hit.at < 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = midReportConfigRef(db, collegeId).get().then((d) => readMidReportConfig(d.data()));
  value.catch(() => cache.delete(collegeId));
  cache.set(collegeId, { at: Date.now(), value });
  return value;
}
export const forgetMidReportConfig = (collegeId: string) => cache.delete(collegeId);

/** The approved body with the 8 values filled in (the HOD's preview, the Super Admin's sample). */
export function renderMidReportBody(body: string, vars: string[]): string {
  return body.replace(/\{\{(\d{1,2})\}\}/g, (_, n: string) => vars[Number(n) - 1] ?? `{{${n}}}`);
}

/** The sample values the Super Admin's preview and test message use (the original 8). */
export const SAMPLE_MID_REPORT_VARIABLES = sampleMidReportVariables(DEFAULT_MID_REPORT_VARIABLES);
export { midReportValueLabel, sampleMidReportVariables };
