// Group slot rules (pure, no Firestore): one elective period for a whole group, split by hand into batches,
// each batch taught by one faculty. Every student of the group attends together, so a single busy member section
// refuses the whole placement. Batch imbalance is only a warning - the HOD / Timetable Incharge moves students by hand.

export interface BatchPlanInput { batch: string; facultyId: string }
export interface BusyRow { sectionId: string; facultyId?: string; day: string; periodNumber: number }

/** Checks the hand-made batch plan: a label per batch, one faculty per batch, a faculty in only one batch. */
export function batchPlanErrors(batches: BatchPlanInput[]): string[] {
  const errors: string[] = [];
  if (batches.length === 0) errors.push("Add at least one batch.");
  const labels = new Set<string>();
  const faculty = new Set<string>();
  for (const b of batches) {
    const label = b.batch.trim();
    if (!label) errors.push("Every batch needs a name.");
    else if (labels.has(label)) errors.push(`Batch ${label} is listed twice.`);
    labels.add(label);
    if (!b.facultyId) errors.push(`Batch ${label || "?"} needs a faculty.`);
    else if (faculty.has(b.facultyId)) errors.push("The same faculty is given two batches.");
    faculty.add(b.facultyId);
  }
  return errors;
}

/** Warnings only - never moves students. `counts` = students per batch label; `unbatched` = enrolled with no batch. */
export function batchWarnings(counts: Record<string, number>, unbatched: number): string[] {
  const warnings: string[] = [];
  const sizes = Object.entries(counts).filter(([label]) => label !== "");
  if (unbatched > 0) warnings.push(`${unbatched} student${unbatched === 1 ? " has" : "s have"} no batch yet.`);
  if (sizes.length > 1) {
    const values = sizes.map(([, n]) => n);
    if (Math.min(...values) !== Math.max(...values)) {
      const detail = sizes.map(([label, n]) => `${label} ${n}`).join(", ");
      warnings.push(`Batches are not even (${detail}). Move students by hand if this is not intended.`);
    }
  }
  return warnings;
}

/** Member sections that already have a class at this day and period - any of them refuses the group placement. */
export function busyMemberSections(memberSectionIds: string[], busy: BusyRow[], day: string, periodNumber: number): string[] {
  const members = new Set(memberSectionIds);
  const hit = new Set<string>();
  for (const row of busy) {
    if (row.day === day && row.periodNumber === periodNumber && members.has(row.sectionId)) hit.add(row.sectionId);
  }
  return [...hit];
}

/** Faculty already teaching somewhere else at this day and period. */
export function busyFaculty(facultyIds: string[], busy: BusyRow[], day: string, periodNumber: number): string[] {
  const wanted = new Set(facultyIds);
  const hit = new Set<string>();
  for (const row of busy) {
    if (row.day === day && row.periodNumber === periodNumber && row.facultyId && wanted.has(row.facultyId)) hit.add(row.facultyId);
  }
  return [...hit];
}
