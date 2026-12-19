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

export function registerCells(ordered: readonly RegisterSession[], studentId: string): { cells: string[]; attended: number } {
  let attended = 0;
  const cells = ordered.map((r) => {
    const entry = (r.entries ?? []).find((e) => e.studentId === studentId);
    if (!entry) return "-";
    if (isOnDutyMark(entry.status)) return "OD";
    if (entry.status === "PRESENT") { attended += 1; return String(attended); }
    return "A";
  });
  return { cells, attended };
}
