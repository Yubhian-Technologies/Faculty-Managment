import type { PermissionPayload, PermissionStudentRef } from "./types";

// Denormalised, indexable copies of facts the permission listings filter on. They are written once, when a request is
// raised, so every view ("my department", "my mentees", "my class") is one indexed query instead of a fetch-all that
// is filtered in memory. Requests raised before this existed are filled in by scripts/backfill-permission-index-fields.mts.

export type PermissionIndexFields = Pick<PermissionPayload, "studentIds" | "ownerDepartment" | "years" | "sectionKeys" | "mentorUids">;

/** "<section>|<year>" - what a class incharge's view and the section feed look requests up by. */
export const sectionKeyOf = (s: { section: string; year: number }) => `${s.section}|${s.year}`;

const uniq = <T,>(xs: T[]) => Array.from(new Set(xs));

/** `ownerDepartment` is the department whose HOD answers for these students' year (see directory.yearOwnerOf). */
export function buildIndexFields(students: readonly PermissionStudentRef[], ownerDepartment: string): PermissionIndexFields {
  return {
    studentIds: uniq(students.map((s) => s.id)),
    ownerDepartment,
    years: uniq(students.map((s) => s.year)).sort((a, b) => a - b),
    sectionKeys: uniq(students.map(sectionKeyOf)),
    mentorUids: uniq(students.flatMap((s) => (s.mentorUid ? [s.mentorUid] : []))),
  };
}

/** True when a stored request carries the index fields (older ones do not until backfilled). */
export const hasIndexFields = (p: Partial<PermissionPayload>) => Array.isArray(p.studentIds) && typeof p.ownerDepartment === "string";
