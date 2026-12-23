import type { AutoPoint, HiddenPoint, MonthlyReport, MonthlyReportSection } from "@/types/monthlyReport";

// Pure rules of the Monthly Department Report (types/monthlyReport.ts). Client-safe.

export const MAX_SECTIONS = 40;
export const MAX_POINTS_PER_SECTION = 40;
export const MAX_POINT_LENGTH = 2000;
export const MAX_TITLE_LENGTH = 120;

/** The college's template (MONTHLY-REPORT), used until the Principal saves their own list. */
export const DEFAULT_SECTIONS: MonthlyReportSection[] = [
  ["examinations", "Examinations", "III B.Tech. I Semester Regular / Supplementary Examinations were conducted from DD-MM-YYYY to DD-MM-YYYY."],
  ["well-being", "Well-being Activities", "(Event name) was conducted for II B.Tech. students on DD-MM-YYYY at (venue) wherein 00 students actively participated. A two line briefing about the event."],
  ["publications", "Publications", "(Faculty name, designation, department) has published a research paper titled \"...\" in SCOPUS, journal link."],
  ["organized", "Organized by Department (Workshops / Conferences / Seminars / Guest Lectures / FDPs / Hackathons, etc.)", "The Department of CSE has conducted a workshop on \"title\" on DD-MM-YYYY for students of III B.Tech. at (venue) wherein xx participants were present. A sentence on the resource person(s)."],
  ["attended-faculty", "Attended by Faculty (Workshops / Conferences / Seminars / Guest Lectures / FDPs / Hackathons, etc.)", "Dr. XXXX, Assistant Professor in EEE, has attended a workshop on \"title\" conducted by \"organizers\" on / from - to at (venue)."],
  ["attended-students", "Attended by Students (Workshops / Conferences / Seminars / Guest Lectures / Hackathons, etc.)", "Ms. XXXX, II year student of ME branch, has attended a workshop on \"title\" conducted by \"organizers\" on / from - to at (venue)."],
  ["resource-person", "Faculty Acted as Resource Person / Judge", "Dr. XXXX, Assistant Professor in EEE, acted as \"role\" for \"event\" conducted at \"venue\" by \"organizer\" on / from - to."],
  ["faculty-awards", "Faculty Achievements / Awards", "Dr. XXXX, Assistant Professor in CE Department has received \"award\" from \"organizers\" on (date) at (venue)."],
  ["student-awards", "Student Achievements / Awards", "Ms. XXXX, I year student of AI branch won \"place\" in \"competition\" organized by \"organizers\" on (date) at (venue)."],
  ["visits", "Industrial / Field Visits", "00 students of II CE branch were taken to \"place / company\" on (date) as a part of field work. A two line briefing about the visit."],
  ["placements", "Placements", "Ms. XXXX of IV B.Tech. (branch) got placed in \"company\" with a package of Rs. 0.0 LPA."],
  ["internships", "Internships", "Ms. XXXX of IV B.Tech. (branch) selected for internship in \"company\" for (period) on a monthly stipend of Rs. XXX."],
  ["guests", "Special Guests Visited the Campus / Department", "(Guest name, designation, company, place) visited the campus / department on (date). A two line brief of the purpose."],
  ["other", "Other Special Events", ""],
].map(([id, title, hint]) => ({ id, title, hint, active: true }));

/** "YYYY-MM" of a real month, never after `currentMonth` (IST). */
export function isReportMonth(month: unknown, currentMonth: string): month is string {
  return typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= currentMonth;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[m - 1] ?? ""} ${y}`;
}

function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "section";
}

/**
 * The Principal's edited list. Sections already stored are never dropped - one left out of
 * `input` comes back inactive, so points HODs wrote under it still show and print.
 * Returns an error message instead when the list is not valid.
 */
export function cleanSections(input: unknown, stored: MonthlyReportSection[]): MonthlyReportSection[] | string {
  if (!Array.isArray(input)) return "Add at least one section.";
  const out: MonthlyReportSection[] = [];
  const ids = new Set<string>();
  for (const raw of input) {
    const r = (raw ?? {}) as { id?: unknown; title?: unknown; hint?: unknown; active?: unknown };
    const title = typeof r.title === "string" ? r.title.trim().replace(/\s+/g, " ") : "";
    if (!title) return "Enter a title for every section.";
    if (title.length > MAX_TITLE_LENGTH) return `Keep each section title within ${MAX_TITLE_LENGTH} characters.`;
    let id = typeof r.id === "string" && /^[a-z0-9-]{1,60}$/.test(r.id) ? r.id : slug(title);
    for (let n = 2; ids.has(id); n++) id = `${slug(title)}-${n}`;
    ids.add(id);
    const hint = typeof r.hint === "string" ? r.hint.trim().slice(0, MAX_POINT_LENGTH) : "";
    out.push({ id, title, hint, active: r.active !== false });
  }
  if (!out.some((s) => s.active)) return "Keep at least one section.";
  for (const s of stored) if (!ids.has(s.id)) out.push({ ...s, active: false });
  if (out.length > MAX_SECTIONS * 2) return `Keep the list within ${MAX_SECTIONS} sections.`;
  if (out.filter((s) => s.active).length > MAX_SECTIONS) return `Keep the list within ${MAX_SECTIONS} sections.`;
  return out;
}

/**
 * A HOD's points: only sections that exist, blank points dropped, each trimmed.
 * Returns an error message instead when something is too long.
 */
export function cleanEntries(input: unknown, sections: MonthlyReportSection[]): Record<string, string[]> | string {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const known = new Map(sections.map((s) => [s.id, s]));
  const out: Record<string, string[]> = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    const section = known.get(id);
    if (!section || !Array.isArray(raw)) continue;
    const points = raw.filter((p): p is string => typeof p === "string").map((p) => p.trim()).filter(Boolean);
    if (points.length > MAX_POINTS_PER_SECTION) return `Keep "${section.title}" within ${MAX_POINTS_PER_SECTION} points.`;
    const long = points.find((p) => p.length > MAX_POINT_LENGTH);
    if (long) return `Keep each point in "${section.title}" within ${MAX_POINT_LENGTH} characters.`;
    if (points.length) out[id] = points;
  }
  return out;
}

/** The automatic points a HOD left out; each needs a reason. */
export function cleanHidden(input: unknown): HiddenPoint[] | string {
  if (!Array.isArray(input)) return [];
  const out = new Map<string, HiddenPoint>();
  for (const raw of input) {
    const r = (raw ?? {}) as { key?: unknown; text?: unknown; reason?: unknown };
    const key = typeof r.key === "string" ? r.key.slice(0, 200) : "";
    if (!key) continue;
    const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 300) : "";
    if (!reason) return "Enter a reason for every hidden point.";
    out.set(key, { key, reason, text: typeof r.text === "string" ? r.text.slice(0, MAX_POINT_LENGTH) : "" });
  }
  return out.size > 500 ? "Too many points are hidden." : [...out.values()];
}

/** The automatic points to freeze at submit: hidden ones and removed sections left out. */
export function freezeAutoPoints(points: AutoPoint[], hidden: HiddenPoint[], sections: MonthlyReportSection[]): Record<string, string[]> {
  const skip = new Set(hidden.map((h) => h.key));
  const active = new Set(sections.filter((s) => s.active).map((s) => s.id));
  const out: Record<string, string[]> = {};
  for (const p of points) {
    if (active.has(p.sectionId) && !skip.has(p.key)) (out[p.sectionId] ??= []).push(p.text);
  }
  return out;
}

export function pointCount(entries: Record<string, string[]>): number {
  return Object.values(entries).reduce((n, list) => n + list.length, 0);
}

/** What prints: sections in list order (removed ones too) that hold at least one point. */
export interface PrintSection {
  title: string;
  /** Department-wise print: plain points. Consolidated: points grouped by department. */
  groups: { department?: string; points: string[] }[];
}

/** A submitted report's points of one section: the automatic ones first, then the typed ones. */
const pointsOf = (r: Pick<MonthlyReport, "entries" | "autoEntries">, sectionId: string) =>
  [...(r.autoEntries?.[sectionId] ?? []), ...(r.entries[sectionId] ?? [])];

export function departmentSections(sections: MonthlyReportSection[], report: Pick<MonthlyReport, "entries" | "autoEntries">): PrintSection[] {
  return sections
    .map((s) => ({ title: s.title, groups: [{ points: pointsOf(report, s.id) }] }))
    .filter((s) => s.groups[0].points.length > 0);
}

export function consolidatedSections(
  sections: MonthlyReportSection[],
  reports: Pick<MonthlyReport, "entries" | "autoEntries" | "departmentName">[],
): PrintSection[] {
  return sections
    .map((s) => ({
      title: s.title,
      groups: reports
        .map((r) => ({ department: r.departmentName, points: pointsOf(r, s.id) }))
        .filter((g) => g.points.length > 0),
    }))
    .filter((s) => s.groups.length > 0);
}
