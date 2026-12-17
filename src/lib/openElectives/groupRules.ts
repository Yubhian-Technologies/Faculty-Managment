import { semLabel } from "@/lib/academic/format";
// Elective groups (Dean Academics): a named set of OEC (Open) or PEC (Professional) master subjects of ONE catalog course +
// regulation (e.g. "OE-I" = S1..S4). A student takes at most one subject of a group per semester
// (enforced at enrollment, Phase 2), so a subject sits in at most one group.

export const GROUP_NAME_MAX = 60;
export type ElectiveCategory = "OEC" | "PEC";
export const ELECTIVE_LABELS: Record<ElectiveCategory, string> = { OEC: "Open Elective", PEC: "Professional Elective" };

/**
 * Which kind of elective a subject category is: OEC / OE / Open Elective = Open, PEC / PE / Professional Elective =
 * Professional. A college may define its own codes under Academics > Categories, often numbered (PE-I, OE II,
 * PEC-3), so a trailing number or roman numeral is ignored. Anything else = not an elective.
 */
export function electiveKindOf(category: unknown): ElectiveCategory | null {
  const raw = typeof category === "string" ? category.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim() : "";
  const base = raw.replace(/(?: (?:[IVX]+|\d+))+$/, "").replace(/^(OE|OEC|PE|PEC)(?:\d+|[IVX]+)$/, "$1");
  if (["OEC", "OE", "OPEN ELECTIVE", "OPEN ELECTIVES"].includes(base)) return "OEC";
  if (["PEC", "PE", "PROFESSIONAL ELECTIVE", "PROFESSIONAL ELECTIVES"].includes(base)) return "PEC";
  return null;
}

/** A stored group with no category (saved before PEC existed) is an Open Elective group. */
export function groupCategory(value: unknown): ElectiveCategory {
  return value === "PEC" ? "PEC" : "OEC";
}

export interface GroupSubject {
  id: string;
  catalogId?: string;
  courseId?: string;
  regulation?: string;
  category?: string;
  /** Group this subject already belongs to, if any. */
  openElectiveGroupId?: string;
}

/** First problem with putting `subjects` into group `groupId` of (catalogId, regulation), or null. */
export function groupSubjectsError(
  subjects: GroupSubject[],
  wantedIds: string[],
  scope: { catalogId: string; regulation: string; category?: ElectiveCategory; courseIds?: string[] },
  groupId?: string,
): string | null {
  if (wantedIds.length === 0) return "Select at least one subject.";
  const byId = new Map(subjects.map((s) => [s.id, s]));
  for (const id of wantedIds) {
    const s = byId.get(id);
    if (!s) return "Subject not found. It may have been deleted.";
    const cat = groupCategory(scope.category);
    if (electiveKindOf(s.category) !== cat) return `Only subjects with the ${ELECTIVE_LABELS[cat]} (${cat}) category can be added.`;
    // Same reading as the Subjects list: a subject belongs to the course through its own catalogId or through any
    // department's Course doc of that catalog entry, and one with no regulation set matches any regulation.
    const inCourse = s.catalogId === scope.catalogId || (!!s.courseId && !!scope.courseIds?.includes(s.courseId));
    if (!inCourse || (!!s.regulation && s.regulation !== scope.regulation))
      return "Every subject must belong to the group's course and regulation.";
    if (s.openElectiveGroupId && s.openElectiveGroupId !== groupId)
      return "A subject is already in another elective group.";
  }
  return null;
}

export function cleanGroupName(value: unknown): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, error: "Enter a group name." };
  if (name.length > GROUP_NAME_MAX) return { ok: false, error: `Group name must be ${GROUP_NAME_MAX} characters or fewer.` };
  return { ok: true, name };
}

// A group is for ONE year and semester of the course (OE-I of Year 2 Semester 3 is not OE-I of Year 3). Groups saved
// before this existed carry neither and keep serving every year and semester until someone edits them.
export interface GroupTerm { year?: number | null; semester?: number | null }

const MAX_GROUP_YEAR = 10;
const MAX_GROUP_SEMESTER = 20;

export function cleanGroupTerm(year: unknown, semester: unknown):
  | { ok: true; year: number; semester: number }
  | { ok: false; error: string } {
  const y = Number(year);
  const s = Number(semester);
  if (!Number.isInteger(y) || y < 1 || y > MAX_GROUP_YEAR) return { ok: false, error: "Select a year." };
  if (!Number.isInteger(s) || s < 1 || s > MAX_GROUP_SEMESTER) return { ok: false, error: "Select a semester." };
  return { ok: true, year: y, semester: s };
}

export const hasGroupTerm = (g: GroupTerm): boolean => !!g.year && !!g.semester;

/** Whether `group` is offered for this year and semester. A group with no year / semester (older) matches any. */
export function groupMatchesTerm(group: GroupTerm, year: number, semester: number): boolean {
  if (group.year && group.year !== year) return false;
  if (group.semester && group.semester !== semester) return false;
  return true;
}

export function groupTermLabel(group: GroupTerm): string {
  return hasGroupTerm(group) ? `Year ${group.year} · Semester ${semLabel(group.semester, group.year)}` : "All years";
}
