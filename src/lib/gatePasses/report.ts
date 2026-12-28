import { compareRollNumbers } from "@/lib/students/listOrder";
import { GatePassError } from "./errors";
import type { GatePassReader } from "./ports";
import { wasUsed } from "./rules";
import type { ActingUser, GatePass, GatePassView } from "./types";

// The college-wide report (Principal / Vice Principal, read only). The date range is read once; department, year and
// status are filtered in the browser over the same rows, so changing a filter reads nothing.

export const REPORT_MAX_DAYS = 31;
export const REPORT_LIMIT = 5000;
/** A student with at least this many used passes in the range is listed as frequent. */
export const FREQUENT_FROM = 3;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export function checkRange(from: string, to: string): void {
  if (![from, to].every((d) => DATE.test(d) && Number.isFinite(dayNumber(d)))) throw new GatePassError("INVALID", "Select the from and to dates.");
  if (to < from) throw new GatePassError("INVALID", "The to date can't be before the from date.");
  if (dayNumber(to) - dayNumber(from) + 1 > REPORT_MAX_DAYS) throw new GatePassError("INVALID", `Select at most ${REPORT_MAX_DAYS} days.`);
}

/** `truncated` = the range holds more than REPORT_LIMIT passes, so the figures would be short: the page says so. */
export async function collegeReport(reader: GatePassReader, user: ActingUser, from: string, to: string): Promise<{ passes: GatePass[]; truncated: boolean }> {
  checkRange(from, to);
  const found = await reader.listByCollege(user.collegeId, from, to, REPORT_LIMIT + 1);
  const passes = found.slice(0, REPORT_LIMIT).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  return { passes, truncated: found.length > REPORT_LIMIT };
}

/** What a row is called in the report: a waiting request whose time has passed is "Expired" even before the sweep stores it. */
export type ReportStatus = GatePass["status"];
export const reportStatus = (p: Pick<GatePassView, "status" | "isExpired">): ReportStatus => (p.status === "PENDING" && p.isExpired ? "EXPIRED" : p.status);

export interface ReportSummary {
  total: number;
  byStatus: Record<ReportStatus, number>;
  departments: { department: string; total: number; used: number; notDecided: number }[];
  frequent: { studentId: string; name: string; rollNumber: string; department: string; year: number; section: string; used: number }[];
}

export function summarise(passes: readonly GatePassView[]): ReportSummary {
  const byStatus: ReportSummary["byStatus"] = { PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0, REVOKED: 0, EXPIRED: 0 };
  const departments = new Map<string, ReportSummary["departments"][number]>();
  const students = new Map<string, ReportSummary["frequent"][number]>();
  for (const p of passes) {
    const status = reportStatus(p);
    const used = wasUsed(p) ? 1 : 0;
    byStatus[status] += 1;
    const d = departments.get(p.department) ?? { department: p.department, total: 0, used: 0, notDecided: 0 };
    departments.set(p.department, { ...d, total: d.total + 1, used: d.used + used, notDecided: d.notDecided + (status === "EXPIRED" ? 1 : 0) });
    const s = students.get(p.studentId) ?? { studentId: p.studentId, name: p.studentName, rollNumber: p.rollNumber, department: p.department, year: p.year, section: p.section, used: 0 };
    students.set(p.studentId, { ...s, used: s.used + used });
  }
  return {
    total: passes.length, byStatus,
    departments: [...departments.values()].sort((a, b) => b.total - a.total || a.department.localeCompare(b.department)),
    frequent: [...students.values()].filter((s) => s.used >= FREQUENT_FROM).sort((a, b) => b.used - a.used || compareRollNumbers(a.rollNumber, b.rollNumber)),
  };
}
