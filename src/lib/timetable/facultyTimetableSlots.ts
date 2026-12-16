/**
 * Filters a faculty member's timetable slots for display/export on a timetable grid.
 *
 * Subjects flagged "Not in teaching load" (`isNonTeachingLoad` / `excludeFromResume` /
 * `NON_TEACHING` — such as Technical Talks, Gate, Counselling, Library) are kept so the
 * faculty member still sees every scheduled class they teach; only workload/resume counts
 * exclude them. CRT periods (`kind === "CRT"`) are kept too: they are periods the person must attend, so they show
 * on their individual timetable whether or not they are in the teaching load. Optional leave-substitution
 * rows (`substitute_*`) are excluded when building a standing (permanent) timetable.
 */
export function filterFacultyTimetableSlots<T extends { id?: string; kind?: string | null }>(
  slots: readonly T[],
  opts: { includeSubstitutes?: boolean } = {},
): T[] {
  return slots.filter((s) => {
    if (!opts.includeSubstitutes && String(s.id ?? "").startsWith("substitute_")) return false;
    return true;
  });
}
