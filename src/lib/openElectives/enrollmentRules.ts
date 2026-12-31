// Open Elective enrollment: a student takes ONE subject of a group per academic year + semester. The doc id carries
// the group (not the subject), so re-picking another subject of the group overwrites the same doc.

export function enrollmentId(groupId: string, academicYear: string, semester: number, studentId: string): string {
  return `${groupId}__${academicYear}__s${semester}__${studentId}`;
}

export function cleanTerm(academicYear: unknown, semester: unknown):
  | { ok: true; academicYear: string; semester: number }
  | { ok: false; error: string } {
  const ay = typeof academicYear === "string" ? academicYear.trim() : "";
  if (!/^\d{4}-\d{2}$/.test(ay)) return { ok: false, error: "Select an academic year." };
  const sem = Number(semester);
  if (!Number.isInteger(sem) || sem < 1 || sem > 12) return { ok: false, error: "Select a semester." };
  return { ok: true, academicYear: ay, semester: sem };
}

/** Why a student can't take an open elective now, or null. Only Regular students enroll. */
export function studentBlock(status: string | undefined): string | null {
  const s = status ?? "REGULAR";
  if (s === "REGULAR") return null;
  return s === "DETAINED" ? "Detained" : s === "DISCONTINUED" ? "Discontinued" : "Not a current student";
}

/** Timetable In-charge cells {departmentName, year} -> may this student be enrolled by that person. */
export function inchargeCovers(cells: { departmentName: string; year: number }[], student: { department: string; year: number }): boolean {
  return cells.some((c) => c.departmentName === student.department && c.year === student.year);
}

/**
 * Why a student's elective batch can't change now, or null. Once a batch has its faculty, moving a student out of it
 * (to another batch or subject, or removing them) would leave a section with a stale class. A student with no batch may
 * still join one - a late joiner; lib/openElectives/joinBatch.ts gives their section the class if it has none.
 */
export function batchLockBlock(from: string, to: string, locked: ReadonlySet<string>): string | null {
  if (from === to || !from) return null;
  const label = [from, to].find((b) => b && locked.has(b));
  return label ? `Batch ${label} already has a faculty assigned. Remove the faculty from the batch first` : null;
}
