import { dmy } from "@/lib/utils";
import type { UploadRow } from "@/lib/faculty/monthlyUploadSheet";

export type RecordMode = "attendance" | "leave";

export const isLeaveCode = (code: string) => /^(CL|SL|EL|OD)(\/2)?$/.test(code);

export interface LeaveEntry { employeeId: string; date: string; code: string }

/**
 * The filled cells of a leave sheet. Blank and H change nothing; P cancels a leave. Anything else, a future date or a
 * person not on the list is reported, not saved.
 */
export function leaveEntries(rows: UploadRow[], known: Set<string>, today: string): { entries: LeaveEntry[]; problems: string[] } {
  const entries: LeaveEntry[] = [];
  const problems: string[] = [];
  for (const r of rows) {
    const filled = Object.entries(r.days)
      .map(([date, raw]) => [date, raw.trim().toUpperCase().replace(/\s+/g, "")] as const)
      .filter(([, code]) => code && code !== "H");
    if (!filled.length) continue;
    if (!known.has(r.employeeId.toLowerCase())) {
      problems.push(`Row ${r.row} (${r.employeeId}): Not in this group.`);
      continue;
    }
    for (const [date, code] of filled) {
      if (!isLeaveCode(code) && code !== "P") problems.push(`Row ${r.row} (${r.employeeId}), ${dmy(date)}: "${code}" is not a leave code.`);
      else if (date > today) problems.push(`Row ${r.row} (${r.employeeId}), ${dmy(date)}: Select today or an earlier date.`);
      else entries.push({ employeeId: r.employeeId, date, code });
    }
  }
  return { entries, problems };
}
