import type { CourseYearTiming, LabFreeWindow, LabOccupancyEntry } from "@/types";
import { cellsOverlap, formatInterval, periodInterval, type TimingLookup } from "@/lib/timetable/facultyOverlap";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";

// Which periods a lab is used in, where two sections want it at once, and when it is free. Pure functions over
// already-loaded slots: the route loads, this decides. "At once" is judged on the CLOCK (the same rule that stops a
// faculty member being in two places - lib/timetable/facultyOverlap.ts), because years run their own period timings:
// Year 1 period 3 and Year 2 period 2 can be the same hour.

/** The slot fields occupancy needs (a stored TimetableSlot has all of them). */
export interface LabSlotInput {
  id: string;
  labId?: string | null;
  day: string;
  periodNumber: number;
  courseId: string;
  year: number;
  sectionId: string;
  subjectName?: string;
  facultyName?: string;
  department?: string;
  labBatch?: string;
}

export function toOccupancyEntry(slot: LabSlotInput, lookup: TimingLookup, sectionName: string): LabOccupancyEntry {
  const interval = periodInterval(lookup(slot.courseId, slot.year), slot.periodNumber);
  return {
    slotId: slot.id,
    day: slot.day,
    periodNumber: slot.periodNumber,
    time: interval ? formatInterval(interval) : "",
    startMinutes: interval?.start ?? null,
    endMinutes: interval?.end ?? null,
    courseId: slot.courseId,
    year: slot.year,
    sectionId: slot.sectionId,
    sectionName,
    department: slot.department ?? "",
    subjectName: slot.subjectName ?? "",
    facultyName: slot.facultyName ?? "",
    ...(slot.labBatch ? { labBatch: slot.labBatch } : {}),
  };
}

const sameDay = (a: LabOccupancyEntry, b: LabOccupancyEntry) => a.day === b.day;

/** Two entries clash when they are different sections holding the lab at overlapping clock times. */
export function entriesClash(a: LabOccupancyEntry, b: LabOccupancyEntry, lookup: TimingLookup): boolean {
  // The same section in the same period is one class (several faculty, or two batches of one lab) - never a clash.
  if (a.sectionId === b.sectionId || !sameDay(a, b)) return false;
  return cellsOverlap(a, b, lookup);
}

/** Every clashing pair in one lab's week. O(n log n) on the sorted day, not O(n^2) over the whole week. */
export function findClashes(entries: readonly LabOccupancyEntry[], lookup: TimingLookup): { slotIds: [string, string]; day: string }[] {
  const byDay = new Map<string, LabOccupancyEntry[]>();
  for (const e of entries) {
    const list = byDay.get(e.day);
    if (list) list.push(e); else byDay.set(e.day, [e]);
  }
  const clashes: { slotIds: [string, string]; day: string }[] = [];
  for (const [day, list] of byDay) {
    const sorted = [...list].sort((a, b) => (a.startMinutes ?? a.periodNumber * 1000) - (b.startMinutes ?? b.periodNumber * 1000));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        // Sorted by start: once a later entry starts at or after this one ends, no further entry can overlap it.
        const a = sorted[i], b = sorted[j];
        if (a.endMinutes != null && b.startMinutes != null && b.startMinutes >= a.endMinutes) break;
        if (entriesClash(a, b, lookup)) clashes.push({ slotIds: [a.slotId, b.slotId], day });
      }
    }
  }
  return clashes;
}

/** Entries that already hold the lab in `cell`'s clock time on its day, other than the same section's own class. */
export function conflictsFor(
  cell: { day: string; periodNumber: number; courseId: string; year: number; sectionId: string },
  entries: readonly LabOccupancyEntry[],
  lookup: TimingLookup,
  ignoreSlotIds: ReadonlySet<string> = new Set()
): LabOccupancyEntry[] {
  return entries.filter(
    (e) => !ignoreSlotIds.has(e.slotId) && e.sectionId !== cell.sectionId && e.day === cell.day && cellsOverlap(cell, e, lookup)
  );
}

/** One column of the weekly grid: a clock band some course-year runs a period in. */
export interface PeriodBand {
  start: number;
  end: number;
  label: string;
}

/**
 * The college's distinct period bands, sorted by start. Two years that run the same hour share one column, and a
 * year that starts at 8.00 while another starts at 8.50 each get their own, so "free" is judged on the real clock.
 */
export function periodBands(timings: readonly CourseYearTiming[]): PeriodBand[] {
  const seen = new Map<string, PeriodBand>();
  for (const t of timings) {
    const rows = t.periods && t.periods.length > 0 ? t.periods : defaultPeriodTimings(t);
    for (const row of rows) {
      const interval = periodInterval(t, row.period);
      if (!interval) continue;
      const key = `${interval.start}-${interval.end}`;
      if (!seen.has(key)) seen.set(key, { start: interval.start, end: interval.end, label: formatInterval(interval) });
    }
  }
  return [...seen.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The bands of `days` in which no entry holds the lab. Adjacent free bands stay separate (they are different periods). */
export function freeWindows(entries: readonly LabOccupancyEntry[], bands: readonly PeriodBand[], days: readonly string[]): LabFreeWindow[] {
  const busyByDay = new Map<string, LabOccupancyEntry[]>();
  for (const e of entries) {
    const list = busyByDay.get(e.day);
    if (list) list.push(e); else busyByDay.set(e.day, [e]);
  }
  const free: LabFreeWindow[] = [];
  for (const day of days) {
    const busy = busyByDay.get(day) ?? [];
    for (const band of bands) {
      const taken = busy.some((e) => e.startMinutes != null && e.endMinutes != null && e.startMinutes < band.end && band.start < e.endMinutes);
      if (!taken) free.push({ day, start: band.start, end: band.end });
    }
  }
  return free;
}

/** True when the lab has no entry overlapping [start, end) on `day` - the "free right now / at this time" question. */
export function isFreeAt(entries: readonly LabOccupancyEntry[], day: string, start: number, end: number): boolean {
  return !entries.some((e) => e.day === day && e.startMinutes != null && e.endMinutes != null && e.startMinutes < end && start < e.endMinutes);
}
