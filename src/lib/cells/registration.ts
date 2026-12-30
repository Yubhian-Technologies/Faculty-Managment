import { z } from "zod";
import { plainText, sanitizeRich } from "./richText";
import type { CellEventPayload } from "./types";

// Registration for a cell's event: the coordinator builds a form (like a Google Form), the students of the audience fill it
// in their own FMS login. Who they are (name, email, regd. no, branch, year, section, mobile) comes from the student's own
// record, never typed; only the extra questions are answered. Whether a form is open is worked out from the clock, so
// scheduling needs no job to take effect. Pure: no I/O.

export const AUTO_FIELDS = [
  ["name", "Name"], ["email", "Email"], ["regdNo", "Regd. No"], ["branch", "Branch"], ["year", "Year"], ["section", "Section"], ["mobile", "Mobile No"],
] as const;
export type AutoKey = (typeof AUTO_FIELDS)[number][0];
const AUTO_KEYS = AUTO_FIELDS.map(([k]) => k) as [AutoKey, ...AutoKey[]];

export const FIELD_TYPES = ["TEXT", "PARAGRAPH", "RADIO", "MULTISELECT", "SELECT", "FILE", "SCALE", "RATING", "GRID_RADIO", "GRID_CHECK", "NUMBER", "DATE", "TIME"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "Short Answer", PARAGRAPH: "Paragraph", RADIO: "Multiple Choice", MULTISELECT: "Checkboxes", SELECT: "Drop-down", FILE: "File Upload", SCALE: "Linear Scale", RATING: "Rating",
  GRID_RADIO: "Multiple-Choice Grid", GRID_CHECK: "Tick Box Grid", NUMBER: "Number", DATE: "Date", TIME: "Time",
};
/** The type menu, in the groups Google Forms shows (Number is still understood for older forms but no longer offered). */
export const FIELD_TYPE_GROUPS: FieldType[][] = [
  ["TEXT", "PARAGRAPH"], ["RADIO", "MULTISELECT", "SELECT"], ["FILE"], ["SCALE", "RATING", "GRID_RADIO", "GRID_CHECK"], ["DATE", "TIME"],
];
export const isGrid = (t: ItemType) => t === "GRID_RADIO" || t === "GRID_CHECK";
/** Types whose answer is picked from a list the coordinator writes. */
export const CHOICE_TYPES: readonly FieldType[] = ["RADIO", "MULTISELECT", "SELECT"];

/** Blocks that carry no answer: a title with text, a picture, a video, or a section heading that splits the form. */
export const BLOCK_TYPES = ["TITLE", "IMAGE", "VIDEO", "SECTION"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type ItemType = FieldType | BlockType;
export const ITEM_TYPES = [...FIELD_TYPES, ...BLOCK_TYPES] as [ItemType, ...ItemType[]];
export const isBlock = (t: ItemType): t is BlockType => (BLOCK_TYPES as readonly string[]).includes(t);
export const isChoice = (t: ItemType) => (CHOICE_TYPES as readonly string[]).includes(t);

/** The video id of a YouTube link (watch, short or embed form), or null. */
export function youtubeId(url: string): string | null {
  const m = /^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})(?:[?&#].*)?$/.exec(url.trim());
  return m ? m[1] : null;
}

/** The look of a form (the colour of its header and accents), chosen by the coordinator. */
export const THEME_KEYS = ["indigo", "blue", "teal", "green", "amber", "rose", "slate"] as const;
export type ThemeKey = (typeof THEME_KEYS)[number];

export interface FormField {
  id: string; label: string; type: ItemType; required: boolean;
  /** IMAGE: an uploaded picture. VIDEO: a YouTube link. */
  url?: string;
  /** A line of help under the question. */
  description?: string;
  options?: string[];
  /** Linear scale: 1 to `scaleMax` (2 to 10, default 5), with optional words for each end. */
  scaleMax?: number; lowLabel?: string; highLabel?: string;
  /** Grids: the rows (what is asked) and the columns (the choices), one answer per row (multiple-choice grid) or any number (tick box grid). */
  rows?: string[]; columns?: string[];
  /** A picture under the question; a picture for each choice (same order as `options`, "" for none; multiple choice and checkboxes only); and an "Other" choice the student fills in. */
  imageUrl?: string; optionImages?: string[]; hasOther?: boolean;
}

/** "YYYY-MM-DDTHH:mm" in IST, the same shape the event's own times are stored in, so the two compare as plain strings. */
export type IstKey = string;

/** A text that may carry bold / italic / underline / links: reduced to those on the way in, and limited by its words, not its markup. */
const rich = (maxWords: number) => z.string().max(maxWords * 6).transform(sanitizeRich).refine((v) => plainText(v).length <= maxWords, `Keep it within ${maxWords} characters`);

export const formInputSchema = z.object({
  fields: z.array(z.object({
    id: z.string().trim().min(1).max(40),
    label: z.string().trim().max(1200),
    type: z.enum(ITEM_TYPES),
    url: z.string().trim().max(2000).optional(),
    required: z.boolean(),
    description: rich(300).optional(),
    options: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
    scaleMax: z.number().int().min(2).max(10).optional(),
    imageUrl: z.string().trim().max(2000).optional(),
    optionImages: z.array(z.string().trim().max(2000)).max(30).optional(),
    hasOther: z.boolean().optional(),
    rows: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    columns: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    lowLabel: z.string().trim().max(40).optional(),
    highLabel: z.string().trim().max(40).optional(),
  })).max(50),
  /** What students see at the top of the form (the event's own title when blank). */
  title: z.string().trim().max(150).optional(),
  description: rich(1000).optional(),
  theme: z.enum(THEME_KEYS).optional(),
  headerImageUrl: z.string().trim().max(2000).optional(),
  autoFields: z.array(z.enum(AUTO_KEYS)).max(AUTO_KEYS.length),
  publishAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose when registration opens"),
  closeAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose when registration closes"),
  capacity: z.number().int().positive().max(100_000).optional(),
  /** Students attend in time slots the coordinators divide them into after registration (see slots.ts) instead of the whole event time. */
  slotted: z.boolean().optional(),
})
  .refine((v) => v.closeAt > v.publishAt, { message: "Registration must close after it opens", path: ["closeAt"] })
  .superRefine((v, ctx) => {
    const ids = new Set<string>();
    v.fields.forEach((f, i) => {
      if (ids.has(f.id)) ctx.addIssue({ code: "custom", message: "Every question needs its own id", path: ["fields", i] });
      ids.add(f.id);
      if (plainText(f.label).length > 200) ctx.addIssue({ code: "custom", message: "Keep each question or heading within 200 characters", path: ["fields", i] });
      if (!isBlock(f.type) && !plainText(f.label)) ctx.addIssue({ code: "custom", message: "Give every question a title", path: ["fields", i] });
      if ((f.type === "TITLE" || f.type === "SECTION") && !plainText(f.label)) ctx.addIssue({ code: "custom", message: "Give every title and section a heading", path: ["fields", i] });
      if (f.type === "IMAGE" && !f.url) ctx.addIssue({ code: "custom", message: "Upload the picture or remove it", path: ["fields", i] });
      if (f.type === "VIDEO" && !(f.url && youtubeId(f.url))) ctx.addIssue({ code: "custom", message: "Paste a YouTube link for the video", path: ["fields", i] });
      if (isGrid(f.type) && ((f.rows?.length ?? 0) < 1 || (f.columns?.length ?? 0) < 2)) ctx.addIssue({ code: "custom", message: `Add at least one row and two columns to "${plainText(f.label)}"`, path: ["fields", i] });
      if (isChoice(f.type) && (f.options?.length ?? 0) < 2) ctx.addIssue({ code: "custom", message: `Add at least two choices to "${plainText(f.label)}"`, path: ["fields", i] });
    });
  })
  // A question's title may carry formatting; a heading or caption of a block is plain text and is left exactly as typed.
  .transform((v) => ({ ...v, fields: v.fields.map((f) => (isBlock(f.type) ? f : { ...f, label: sanitizeRich(f.label) })) }));
export type FormInput = z.infer<typeof formInputSchema>;


/** What is saved per event (the event's own facts are copied in, so a student's list needs no second read). */
/** A time slot of a slotted event; `startAt` / `endAt` are IST keys inside the event's own time. */
export interface EventSlot { id: string; name: string; startAt: string; endAt: string }

export interface RegistrationForm extends FormInput {
  /** The slots the coordinators divided the registered students into (only for a `slotted` form). */
  slots?: EventSlot[];
  eventId: string;
  cellId: string;
  event: Pick<CellEventPayload, "title" | "cellName" | "audience" | "department" | "venue" | "startAt" | "endAt" | "years" | "departments" | "bannerUrl" | "mode" | "description">;
  /** The coordinator closed registration early. */
  closed?: boolean;
  registeredCount: number;
  publishedNotifiedAt?: string;
  createdByUid: string;
  updatedAt: string; // ISO
}

export interface Registration {
  id: string; // `${eventId}__${studentId}`
  eventId: string;
  studentId: string;
  uid: string;
  profile: Record<AutoKey, string>;
  answers: Record<string, string | string[]>;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  /** Kept in step with `attendance` (set for Present / Late) so older readers still work. */
  checkedInAt?: string; // ISO
  attendance?: Attendance;
  /** The slot this student attends (a slotted event); none until a coordinator assigns one. */
  slotId?: string;
}

export const ATTENDANCE_STATUSES = ["PRESENT", "LATE", "ABSENT"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export interface Attendance { status: AttendanceStatus; markedAt: string; markedByUid: string; markedByName: string; remark?: string }

/** The attendance of a registration; a legacy check-in with no record reads as Present at that time. null = Not Marked. */
export function attendanceOf(r: Pick<Registration, "attendance" | "checkedInAt">): Attendance | null {
  if (r.attendance) return r.attendance;
  return r.checkedInAt ? { status: "PRESENT", markedAt: r.checkedInAt, markedByUid: "", markedByName: "" } : null;
}

export interface AttendanceSummary { registered: number; present: number; late: number; absent: number; notMarked: number; percent: number | null }

/** Counts for the event; percent = (present + late) of those registered, null while nobody is registered. */
export function attendanceSummary(regs: Pick<Registration, "attendance" | "checkedInAt">[]): AttendanceSummary {
  let present = 0, late = 0, absent = 0;
  for (const r of regs) {
    const s = attendanceOf(r)?.status;
    if (s === "PRESENT") present++; else if (s === "LATE") late++; else if (s === "ABSENT") absent++;
  }
  const registered = regs.length;
  return { registered, present, late, absent, notMarked: registered - present - late - absent, percent: registered ? Math.round(((present + late) / registered) * 100) : null };
}

export const registrationId = (eventId: string, studentId: string) => `${eventId}__${studentId}`;

export type FormState = "SCHEDULED" | "OPEN" | "CLOSED";

/** Open from `publishAt` until `closeAt`, unless the coordinator closed it early. `now` is an IST key. */
export function formState(f: Pick<RegistrationForm, "publishAt" | "closeAt" | "closed">, now: IstKey): FormState {
  if (f.closed || now >= f.closeAt) return "CLOSED";
  return now < f.publishAt ? "SCHEDULED" : "OPEN";
}

/** The current IST time as an IstKey. */
export const istNowKey = (at: Date = new Date()): IstKey => at.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(" ", "T");

/** Is this student in the event's audience? Years and departments; no departments named = every department. */
export function studentEligible(s: { year: number; department: string; secondaryDepartment?: string }, e: Pick<CellEventPayload, "years" | "departments">): boolean {
  if (!e.years.includes(s.year)) return false;
  if (e.departments.length === 0) return true;
  return e.departments.includes(s.department) || (!!s.secondaryDepartment && e.departments.includes(s.secondaryDepartment));
}

/** The identity block of a registration, from the student's own record. */
export function profileOf(s: { name?: string; email?: string; rollNumber?: string; department?: string; year?: number; section?: string; mobileNo?: string }): Record<AutoKey, string> {
  return { name: s.name ?? "", email: s.email ?? "", regdNo: s.rollNumber ?? "", branch: s.department ?? "", year: s.year ? String(s.year) : "", section: s.section ?? "", mobile: s.mobileNo ?? "" };
}

/** Seats still free on a form with a limit (0 when full), or null when there is no limit. */
export const seatsLeftOf = (f: { capacity?: number; registeredCount: number }): number | null => (f.capacity ? Math.max(0, f.capacity - f.registeredCount) : null);

/** What a student's own words for an "Other" choice look like once saved: "Other: <their text>". */
export const OTHER_ANSWER = /^Other: \S.{0,99}$/;

/** Checks the answers against the form's questions and keeps only what was asked. Throws a plain message on the first problem. */
export function cleanAnswers(fields: readonly FormField[], raw: Record<string, unknown>): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const f of fields) {
    if (isBlock(f.type)) continue;
    const v = raw[f.id];
    if (f.type === "MULTISELECT") {
      const picks = Array.isArray(v) ? v.map(String).map((x) => x.trim()).filter((x) => f.options?.includes(x) || (f.hasOther && OTHER_ANSWER.test(x))).map((x) => x.slice(0, 108)) : [];
      if (f.required && picks.length === 0) throw new Error(`Answer "${plainText(f.label)}".`);
      if (picks.length) out[f.id] = picks;
      continue;
    }
    if (isGrid(f.type)) {
      const rowOf = new Map<string, string>();
      for (const r of f.rows ?? []) for (const c of f.columns ?? []) rowOf.set(`${r}: ${c}`, r);
      const picks = Array.isArray(v) ? v.map(String).filter((x) => rowOf.has(x)) : [];
      const perRow = new Map<string, number>();
      for (const x of picks) perRow.set(rowOf.get(x)!, (perRow.get(rowOf.get(x)!) ?? 0) + 1);
      if (f.type === "GRID_RADIO" && [...perRow.values()].some((n) => n > 1)) throw new Error(`Choose one answer per row for "${plainText(f.label)}".`);
      if (f.required && (f.rows ?? []).some((r) => !perRow.has(r))) throw new Error(`Answer every row of "${plainText(f.label)}".`);
      if (picks.length) out[f.id] = picks;
      continue;
    }
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) { if (f.required) throw new Error(`Answer "${plainText(f.label)}".`); continue; }
    if ((f.type === "SELECT" || f.type === "RADIO") && !f.options?.includes(s) && !(f.type === "RADIO" && f.hasOther && OTHER_ANSWER.test(s))) throw new Error(`Choose one of the listed answers for "${plainText(f.label)}".`);
    if ((f.type === "SCALE" || f.type === "RATING") && !(Number.isInteger(Number(s)) && Number(s) >= 1 && Number(s) <= (f.scaleMax ?? 5))) throw new Error(`Choose a rating from 1 to ${f.scaleMax ?? 5} for "${plainText(f.label)}".`);
    if (f.type === "TIME" && !/^\d{2}:\d{2}$/.test(s)) throw new Error(`Enter a valid time for "${plainText(f.label)}".`);
    if (f.type === "NUMBER" && Number.isNaN(Number(s))) throw new Error(`Enter a number for "${plainText(f.label)}".`);
    if (f.type === "DATE" && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Enter a valid date for "${plainText(f.label)}".`);
    out[f.id] = s.slice(0, f.type === "PARAGRAPH" ? 2000 : f.type === "FILE" ? 1000 : 300);
  }
  return out;
}

/** A File Upload answer must be a file this student uploaded for registration forms (never a link to anything else). */
export function isOwnFormFileUrl(url: string, collegeId: string, uid: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "firebasestorage.googleapis.com") return false;
    const object = decodeURIComponent(u.pathname.split("/o/")[1] ?? "");
    return object.startsWith(`cell-form-files/${collegeId}/${uid}/`) && !object.includes("..");
  } catch { return false; }
}
