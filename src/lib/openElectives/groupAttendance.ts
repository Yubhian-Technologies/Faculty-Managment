import type { StudentAttendanceEntry } from "@/types";

// Group elective attendance: the faculty marks ONE list (the batch's students, from several sections). It is saved as
// one ordinary session per section, so every report, percentage and student view reads it unchanged.

export interface BatchStudent { id: string; rollNumber: string; name: string; sectionId: string; sectionName?: string }
export type GroupMark = "PRESENT" | "ABSENT";

const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** The batch's one list: section by section (A, B, C ... - by section name), keeping the given Regd. No order inside each. */
export function bySectionThenGiven<T extends BatchStudent>(students: readonly T[]): T[] {
  return [...students].sort((a, b) => (a.sectionName ?? "").localeCompare(b.sectionName ?? "", undefined, { numeric: true }));
}

/** Weekday code ("MON"...) of a YYYY-MM-DD date. */
export function dayCodeOf(date: string): string {
  return DAY_CODES[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

/** Whole-list check: every student of the batch is marked, nobody else is, and each mark is Present / Absent. */
export function marksError(students: BatchStudent[], marks: Record<string, unknown>): string | null {
  const known = new Set(students.map((s) => s.id));
  for (const id of Object.keys(marks)) if (!known.has(id)) return "The list holds a student who is not in this batch. Reload and try again.";
  for (const s of students) {
    if (marks[s.id] !== "PRESENT" && marks[s.id] !== "ABSENT") return `Mark every student before submitting (${s.rollNumber || s.name} is not marked).`;
  }
  return null;
}

/** One entry list per section, in Regd. No order. */
export function splitBySection(students: BatchStudent[], marks: Record<string, GroupMark>): Map<string, StudentAttendanceEntry[]> {
  const out = new Map<string, StudentAttendanceEntry[]>();
  const sorted = [...students].sort((a, b) => (a.rollNumber || "").localeCompare(b.rollNumber || "") || a.name.localeCompare(b.name));
  for (const s of sorted) {
    out.set(s.sectionId, [...(out.get(s.sectionId) ?? []), { studentId: s.id, rollNumber: s.rollNumber, name: s.name, status: marks[s.id] }]);
  }
  return out;
}
