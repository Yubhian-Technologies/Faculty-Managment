import { sectionFeedsTarget } from "@/lib/sections/sectionLabel";
import type { SectionRow, StudentRow } from "./types";

// Which sections a student (or a cohort) may be placed into.

/** Course document id -> the programme it is a copy of. */
export type CatalogIds = Map<string, string | undefined>;

export function sameProgramme(catalogIdByCourseId: CatalogIds, a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const catA = catalogIdByCourseId.get(a);
  return !!catA && catA === catalogIdByCourseId.get(b);
}

export function cohortTargetSections(
  managedSections: SectionRow[],
  cohort: { dept: string; branch: string; year: string; courseId: string | undefined },
  catalogIdByCourseId: CatalogIds,
): SectionRow[] {
  const base = managedSections.filter((s) =>
    sectionFeedsTarget(s, cohort.dept, cohort.branch)
    && String(s.year) === cohort.year
  );
  // Same softened rule as the per-student Assign dialog's assignTargetSections
  // (see its own comment) - the cohort's declared courseId only disambiguates
  // when the matching sections themselves actually span more than one
  // genuinely different PROGRAMME (catalogId); it must never be able to hide
  // a real section just because it happens to use a different Course
  // document of the exact same programme than however the cohort's own
  // courseId was resolved (see catalogIdByCourseId's own doc-comment).
  const distinctCatalogIds = new Set(base.map((s) => catalogIdByCourseId.get(s.courseId ?? "")).filter(Boolean));
  if (cohort.courseId && distinctCatalogIds.size > 1) {
    const narrowed = base.filter((s) => sameProgramme(catalogIdByCourseId, s.courseId, cohort.courseId));
    if (narrowed.length > 0) return narrowed.sort((a, b) => a.name.localeCompare(b.name));
  }
  return base.sort((a, b) => a.name.localeCompare(b.name));
}

export function studentTargetSections(student: StudentRow, managedSections: SectionRow[], catalogIdByCourseId: CatalogIds): SectionRow[] {
  const base = managedSections.filter((s) =>
    sectionFeedsTarget(s, student.department, student.secondaryDepartment ?? "")
    && s.year === student.year
    // Exclude the section the student is already sitting in - listing it
    // as a "Move" target read as "already in this section" and picking
    // it would just be a no-op re-assign.
    && s.name !== student.section
  );
  // Disambiguates only when the matching sections actually span more than
  // one genuinely different PROGRAMME (catalogId), not merely more than
  // one Course document of the exact same programme - see
  // catalogIdByCourseId's own doc-comment above for why those two docs can
  // legitimately differ for a shared-first-year section.
  const distinctCatalogIds = new Set(base.map((s) => catalogIdByCourseId.get(s.courseId ?? "")).filter(Boolean));
  if (student.courseId && distinctCatalogIds.size > 1) {
    const narrowed = base.filter((s) => sameProgramme(catalogIdByCourseId, s.courseId, student.courseId));
    if (narrowed.length > 0) return narrowed.sort((a, b) => a.name.localeCompare(b.name));
  }
  return base.sort((a, b) => a.name.localeCompare(b.name));
}
