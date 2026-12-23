import { isOnDutyMark } from "@/lib/studentAttendance/counting";

// The cells of one subject's period-wise register: for each student, for each class in order -
//   "A"  absent        "n"  classes attended so far in this subject (1, 2, 3 ...)
//   "OD" on duty (not counted, the running number does not move)        "-"  not on that class's list
// Pure; the route reads the sessions and the roster.

export interface RegisterSession { date: string; periodNumber?: number | null; entries?: { studentId: string; status?: string | null }[] }

/** Classes in time order: by date, then period. */
export function orderSessions<T extends RegisterSession>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.periodNumber ?? 0) - (b.periodNumber ?? 0));
}

/** Classes held FOR this student: every class on their list except an on-duty one (the same rule as the percentages). */
export function heldFromCells(cells: readonly string[]): number {
  return cells.filter((c) => c !== "-" && c !== "OD").length;
}

export interface BatchHeld { label: string; held: number }

/**
 * Classes held per lab batch when a subject's sessions are split by batch: a batch's own classes plus the classes taken
 * for the whole section. The plain class count of the table adds every batch together (2 + 1 + 2 = 5), which is not
 * what any one student sat through (3). Empty when no class was taken by batch.
 */
export function heldByBatch(sessions: readonly { labBatch?: string | null }[]): BatchHeld[] {
  const labels = [...new Set(sessions.map((r) => (r.labBatch ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (labels.length === 0) return [];
  const whole = sessions.filter((r) => !(r.labBatch ?? "").trim()).length;
  return labels.map((label) => ({ label, held: whole + sessions.filter((r) => (r.labBatch ?? "").trim() === label).length }));
}

export function registerCells(ordered: readonly RegisterSession[], studentId: string): { cells: string[]; attended: number } {
  let attended = 0;
  const cells = ordered.map((r) => {
    const entry = (r.entries ?? []).find((e) => e.studentId === studentId);
    if (!entry) return "-";
    if (isOnDutyMark(entry.status)) { attended += 1; return "OD"; } // On Duty is attended (counting.ts); printed as OD
    if (entry.status === "PRESENT") { attended += 1; return String(attended); }
    return "A";
  });
  return { cells, attended };
}
