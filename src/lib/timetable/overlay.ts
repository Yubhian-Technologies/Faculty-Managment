import { istDateKey } from "@/lib/attendance/istTime";

// A CRT (Campus Recruitment Training) overlay slot sits in the SAME cell as the section's regular subject. It is
// written by lib/crt/sync.ts, never by a timetable draft, so the draft / publish / unpin paths must not treat it as a
// pinned cell (that would block the host subject's own placement) and must never adopt or rewrite it.
export const CRT_SLOT_KIND = "CRT" as const;

export function isOverlaySlot(s: { kind?: string | null; assignmentId?: string | null; subjectId?: string | null } | null | undefined): boolean {
  if (!s) return false;
  return s.kind === CRT_SLOT_KIND
    || (typeof s.assignmentId === "string" && s.assignmentId.startsWith("crt_"))
    || s.subjectId === "crt-overlay";
}

// A CRT slot marked "Replace the subject in the timetable" takes its cell over while it runs: the subject's slot stays
// stored (so removing CRT brings it back, and CRT marks can still be copied to it) but is left off every timetable.
export interface CellSlot {
  kind?: string | null;
  sectionId?: string;
  day?: string;
  periodNumber?: number;
  semester?: number | null;
  academicYear?: string | null;
  replacesInTimetable?: boolean;
  /** First date the replacement applies (its From date, else the day it was added). */
  replacesFrom?: string;
  activeTo?: string;
}

const differs = <T>(a: T | null | undefined, b: T | null | undefined) => a != null && b != null && a !== "" && b !== "" && a !== b;

/** The date ranges in which this subject slot is replaced by CRT (empty = never). */
export function crtWindowsFor(slot: CellSlot, replacers: CellSlot[]): { from?: string; to?: string }[] {
  if (isOverlaySlot(slot) || slot.kind === "COUNSELLING") return [];
  return replacers
    .filter((r) => r.replacesInTimetable && isOverlaySlot(r) && r.day === slot.day && r.periodNumber === slot.periodNumber
      && !differs(r.sectionId, slot.sectionId) && !differs(r.semester, slot.semester) && !differs(r.academicYear, slot.academicYear))
    .map((r) => ({ from: r.replacesFrom, to: r.activeTo }));
}

export const isCrtReplaced = (slot: CellSlot, replacers: CellSlot[], date: string): boolean =>
  crtWindowsFor(slot, replacers).some((w) => (!w.from || date >= w.from) && (!w.to || date <= w.to));

/** The slots left on the timetable on `date`. `replacers` defaults to the CRT slots inside the list itself. */
export function withoutCrtReplaced<T>(slots: T[], date: string = istDateKey(), replacers?: CellSlot[]): T[] {
  const marks = ((replacers ?? slots) as CellSlot[]).filter((r) => r.replacesInTimetable);
  return marks.length === 0 ? slots : slots.filter((s) => !isCrtReplaced(s as CellSlot, marks, date));
}
