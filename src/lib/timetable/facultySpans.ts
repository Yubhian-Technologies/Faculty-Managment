import type { TimetableSlot } from "@/types";

/**
 * Wide cells for one day of a faculty's own Teaching Load grid. Same rule as the
 * class timetable (a period merges into the next only when its slots carry
 * `mergeWithNext`), but a merge never runs across a lunch/short break: the part
 * before the break stays one cell, the rest starts a new one. The match with the
 * next period is by subject + section + lab batch only - a faculty only sees their own
 * slots, so a room or substitute difference must not break the merge. A cell holding a class that does not carry on
 * with the rest is never merged (see the loop).
 * `breakAfter(slot)` returns the periods a break follows for that slot's course-year.
 */
/**
 * How many of a wide cell's periods THIS slot occupies. A cell can hold two classes of different course-years, and the
 * merge that widens it may belong to the other one (a first-year lab over periods 3-4 beside a third-year class that has
 * only period 3): that class's time must end with its own period, not with the cell.
 */
export function slotOwnSpan(
  periods: number[],
  slotsAt: (period: number) => TimetableSlot[],
  index: number,
  cellSpan: number,
  slot: Pick<TimetableSlot, "assignmentId" | "labBatch">,
): number {
  let n = 1;
  while (n < cellSpan && slotsAt(periods[index + n]).some((s) => s.assignmentId === slot.assignmentId && (s.labBatch ?? "") === (slot.labBatch ?? ""))) n++;
  return n;
}

export function facultySpans(
  periods: number[],
  slotsAt: (period: number) => TimetableSlot[],
  breakAfter: (slot: TimetableSlot) => Set<number>,
): { spans: Map<number, number>; skipped: Set<number> } {
  const spans = new Map<number, number>();
  const skipped = new Set<number>();
  for (let i = 0; i < periods.length; i++) {
    if (skipped.has(i)) continue;
    // A cell can hold two labs: anchor on the one that is flagged to merge.
    const here = slotsAt(periods[i]);
    const anchor = here.find((s) => s.mergeWithNext) ?? here[0];
    if (!anchor) continue;
    const breaks = breakAfter(anchor);
    let j = i + 1;
    while (j < periods.length) {
      const prev = periods[j - 1];
      if (periods[j] !== prev + 1 || breaks.has(prev)) break;
      // The cell widens only when EVERYTHING in it carries on into the next period. A period that also holds another
      // class which stops there (a third-year lab beside a first-year lab over two periods) stays one period per cell,
      // so each class is shown in the period it is in.
      const here2 = slotsAt(prev);
      const next = slotsAt(periods[j]);
      const same = (x: TimetableSlot, y: TimetableSlot) =>
        x.subjectId === y.subjectId && (x.sectionId ?? "") === (y.sectionId ?? "") && (x.labBatch ?? "") === (y.labBatch ?? "");
      if (!here2.every((s) => s.mergeWithNext && next.some((n) => same(s, n)))) break;
      if (!next.every((n) => here2.some((s) => same(s, n)))) break;
      j++;
    }
    if (j - i > 1) {
      spans.set(i, j - i);
      for (let k = i + 1; k < j; k++) skipped.add(k);
    }
  }
  return { spans, skipped };
}
