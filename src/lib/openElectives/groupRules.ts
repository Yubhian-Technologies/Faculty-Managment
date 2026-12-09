// Elective groups (Dean Academics): a named set of OEC (Open) or PEC (Professional) master subjects of ONE catalog course +
// regulation (e.g. "OE-I" = S1..S4). A student takes at most one subject of a group per semester
// (enforced at enrollment, Phase 2), so a subject sits in at most one group.

export const GROUP_NAME_MAX = 60;
export type ElectiveCategory = "OEC" | "PEC";
export const ELECTIVE_LABELS: Record<ElectiveCategory, string> = { OEC: "Open Elective", PEC: "Professional Elective" };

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
    if (s.category !== cat) return `Only subjects with the ${ELECTIVE_LABELS[cat]} (${cat}) category can be added.`;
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
