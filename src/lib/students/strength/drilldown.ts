import { cleanLabel, normKey, normStatus } from "./config";
import { effectiveBranchName, type CatalogCourse } from "./aggregate";
import { statusMatches } from "./query";
import type { StrengthFilters, StrengthRow } from "./types";

export interface StrengthStudentCriteria {
  program?: string;
  branch?: string;
  year?: number;
  unplaced?: boolean;
  sectionNames?: string[];
  status?: StrengthFilters["status"];
  batch?: string;
}

export interface StrengthStudentItem {
  id: string;
  rollNumber: string;
  name: string;
  department: string;
  filedDepartment?: string;
  course: string;
  year: number;
  section: string;
  batch: string;
  status: string;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Filters raw projected StrengthRows using the exact same normalization rules as
 * `buildStrengthCube` + `buildReport`, so drilldown rows match every table cell 1:1.
 */
export function filterStrengthStudents(
  rows: StrengthRow[],
  courses: CatalogCourse[],
  criteria: StrengthStudentCriteria,
): StrengthStudentItem[] {
  const courseById = new Map<string, CatalogCourse>();
  for (const c of courses) courseById.set(c.id, c);

  const sectionSet = criteria.sectionNames?.length
    ? new Set(criteria.sectionNames.map((s) => normKey(s)))
    : null;
  const statusFilter = criteria.status ?? "ENROLLED";

  const matched: StrengthStudentItem[] = [];
  for (const row of rows) {
    const courseDoc = row.courseId ? courseById.get(row.courseId) : undefined;
    const courseLabel = cleanLabel(courseDoc?.name) || cleanLabel(row.course);
    const programKey = normKey(courseLabel);
    if (criteria.program !== undefined && programKey !== criteria.program) continue;

    const branchLabel = effectiveBranchName(row);
    const branchKey = normKey(branchLabel);
    if (criteria.branch !== undefined && branchKey !== criteria.branch) continue;

    const yrNum = Number(row.year);
    const year = Number.isFinite(yrNum) && yrNum > 0 ? Math.trunc(yrNum) : 0;
    if (criteria.year !== undefined && year !== criteria.year) continue;

    const status = normStatus(row.status);
    if (!statusMatches(status, statusFilter)) continue;

    const sectionLabel = cleanLabel(row.section);
    const sectionKey = normKey(sectionLabel);
    if (criteria.unplaced) {
      if (sectionKey !== "" || status === "DETAINED") continue;
    } else if (sectionSet) {
      if (!sectionSet.has(sectionKey)) continue;
    }

    const batchLabel = cleanLabel(row.batch);
    const batchKey = normKey(batchLabel);
    if (criteria.batch !== undefined && batchKey !== criteria.batch) continue;

    const filedDept = cleanLabel(row.department);
    matched.push({
      id: row.id,
      rollNumber: cleanLabel(row.rollNumber),
      name: cleanLabel(row.name),
      department: branchLabel || filedDept,
      ...(filedDept && branchLabel && filedDept !== branchLabel ? { filedDepartment: filedDept } : {}),
      course: courseLabel,
      year,
      section: sectionLabel,
      batch: batchLabel,
      status,
    });
  }

  return matched.sort(
    (a, b) => collator.compare(a.rollNumber || "\uffff", b.rollNumber || "\uffff") || collator.compare(a.name, b.name),
  );
}
