// The one order every list of subjects is shown in: Theory, then Practical, then the rest (Tutorial, Project,
// Co-Curricular), and by subject name (A-Z) inside each group. Pure - used by pages, routes and exports.

const GROUP_RANK: Record<string, number> = { THEORY: 0, PRACTICAL: 1, TUTORIAL: 2, PROJECT: 3, NON_TEACHING: 4 };
const GROUP_LABEL = ["Theory", "Practical", "Tutorial", "Project", "Co-Curricular"];

export interface SubjectKind {
  type?: string | null;
  isNonTeachingLoad?: boolean;
  name?: string;
}

/** Which block a subject is listed in. "Don't include in teaching load" = Co-Curricular whatever its type says. No
 * recorded type = Practical when the name says lab / practical, else Theory. */
export function subjectGroupRank(s: SubjectKind): number {
  if (s.isNonTeachingLoad) return GROUP_RANK.NON_TEACHING;
  if (s.type && s.type in GROUP_RANK) return GROUP_RANK[s.type];
  return /\b(lab|laboratory|practical)\b/i.test(s.name ?? "") ? GROUP_RANK.PRACTICAL : GROUP_RANK.THEORY;
}

/** A-Z by name, ignoring case and counting numbers as numbers; the code settles equal names. */
export function compareSubjectNames(a: { name?: string; code?: string }, b: { name?: string; code?: string }): number {
  const opts = { numeric: true, sensitivity: "base" } as const;
  return (a.name ?? "").trim().localeCompare((b.name ?? "").trim(), undefined, opts)
    || (a.code ?? "").localeCompare(b.code ?? "", undefined, opts);
}

/** Group first, then name. */
export function compareSubjects(a: SubjectKind & { code?: string }, b: SubjectKind & { code?: string }): number {
  return subjectGroupRank(a) - subjectGroupRank(b) || compareSubjectNames(a, b);
}

/** `rows` in subject order; `of` says what each row's subject is. */
export function sortSubjectRows<T>(rows: readonly T[], of: (row: T) => SubjectKind & { code?: string }): T[] {
  return [...rows].sort((a, b) => compareSubjects(of(a), of(b)));
}

/** The same order split into its headed groups (empty groups left out), for views that separate them. */
export function groupSubjectRows<T>(rows: readonly T[], of: (row: T) => SubjectKind & { code?: string }): { label: string; rows: T[] }[] {
  const out: { label: string; rows: T[] }[] = [];
  for (const row of sortSubjectRows(rows, of)) {
    const label = GROUP_LABEL[subjectGroupRank(of(row))];
    const last = out[out.length - 1];
    if (last?.label === label) last.rows.push(row);
    else out.push({ label, rows: [row] });
  }
  return out;
}

/** Headings over subject COLUMNS already in subject order: each run of one block and how many columns it covers. */
export function subjectColumnSpans<T>(columns: readonly T[], of: (column: T) => SubjectKind): { label: string; count: number }[] {
  const out: { label: string; count: number }[] = [];
  for (const column of columns) {
    const label = GROUP_LABEL[subjectGroupRank(of(column))];
    const last = out[out.length - 1];
    if (last?.label === label) last.count++;
    else out.push({ label, count: 1 });
  }
  return out;
}
