// The three groups an individual student's attendance is read in: Theory, Labs, Non Teaching (Co-Curricular: Counselling,
// Library, Sports ... - subject type Non-teaching, or "Don't include in teaching load"). Derived from the same subject
// rank every subject-wise list is ordered by (history.ts `subjectRank`): 0 theory, 1 practical (lab), 2 tutorial /
// project (read with Theory - class-room work), 3 non-teaching.

export type SubjectAttendanceCategory = "THEORY" | "LAB" | "NON_TEACHING";

export const SUBJECT_ATTENDANCE_CATEGORIES: { key: SubjectAttendanceCategory; label: string; /** The group heading printed above its subjects (as on the section subject list). */ heading: string }[] = [
  { key: "THEORY", label: "Theory", heading: "Theory" },
  { key: "LAB", label: "Labs", heading: "Practical" },
  { key: "NON_TEACHING", label: "Non Teaching", heading: "Co-Curricular" },
];

/** Rows split under their group heading, in Theory / Practical / Co-Curricular order; an empty group is left out. */
export function groupByCategory<T extends { category?: SubjectAttendanceCategory }>(rows: T[]): { key: SubjectAttendanceCategory; heading: string; rows: T[] }[] {
  return SUBJECT_ATTENDANCE_CATEGORIES
    .map((c) => ({ key: c.key, heading: c.heading, rows: rows.filter((r) => (r.category ?? "THEORY") === c.key) }))
    .filter((g) => g.rows.length > 0);
}

export function categoryOfRank(rank: number): SubjectAttendanceCategory {
  if (rank === 3) return "NON_TEACHING";
  if (rank === 1) return "LAB";
  return "THEORY";
}
