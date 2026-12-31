import type { Firestore } from "firebase-admin/firestore";
import { countsFromJoining } from "@/lib/studentAttendance/joiningDate";
import { isPermissionEntry } from "@/lib/studentAttendance/counting";
import { approvedPermissionsOfStudent } from "@/lib/studentPermissions/queries";
import type { PermissionRequest } from "@/lib/studentPermissions/types";
import type { StudentAttendanceSession } from "@/types";
import { within, type PeriodRow, type PermissionRow } from "./attendanceView";

// The detail behind one counselee's attendance figures - server only: every period held for them, and the permissions
// they took. Same counting rule as every report: only sessions that list the student, from their joining date.

export function studentPeriods(sessions: readonly StudentAttendanceSession[], studentId: string, joinedOn?: string): PeriodRow[] {
  const out: PeriodRow[] = [];
  for (const s of sessions) {
    const entry = s.entries.find((e) => e.studentId === studentId);
    if (!entry || !countsFromJoining(s.date, joinedOn)) continue;
    const mark = entry.status === "ON_DUTY" ? "ON_DUTY" : entry.status === "PRESENT" ? "PRESENT" : "ABSENT";
    out.push({
      date: s.date, periodNumber: typeof s.periodNumber === "number" ? s.periodNumber : null, subjectId: s.subjectId,
      mark, permission: isPermissionEntry(entry),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.periodNumber ?? 99) - (b.periodNumber ?? 99));
}

const periodsText = (p: PermissionRequest["payload"]) =>
  p.periodsByDate && new Set(Object.values(p.periodsByDate).map((v) => String(v))).size > 1 ? "Periods vary by day"
    : p.periods === "ALL" ? "All periods" : `P${p.periods.join(", ")}`;

/**
 * The permissions that counted, inside [from, to]: approved ones, and revoked ones up to the day they were revoked (that
 * attendance was kept). A rejected proof, or a revoke that removed the attendance, gave nothing - left out.
 */
export function permissionRows(requests: readonly PermissionRequest[], from: string, to: string): PermissionRow[] {
  return requests.flatMap((r) => {
    const p = r.payload;
    const revoked = r.status === "REVOKED";
    if (p.afterProof?.status === "REJECTED" || (revoked && p.revokedFrom?.pastAttendance === "REMOVE")) return [];
    const dates = p.coverageDates.filter((d) => within(d, from, to) && (!revoked || (!!p.revokedFrom && d <= p.revokedFrom.date))).sort();
    if (dates.length === 0) return [];
    const approval = [...r.history].reverse().find((h) => h.action === "APPROVE");
    return [{ id: r.id, title: p.title, category: p.otherCategory || p.categoryLabel, dates, periods: periodsText(p), approvedBy: approval?.actorName ?? "", revoked }];
  }).sort((a, b) => b.dates[0].localeCompare(a.dates[0]));
}

/** null = could not be read; the report still shows the attendance. */
export async function loadPermissionRows(db: Firestore, collegeId: string, studentId: string, from: string, to: string): Promise<PermissionRow[] | null> {
  try {
    return permissionRows(await approvedPermissionsOfStudent(db, collegeId, studentId), from, to);
  } catch (err) {
    console.error("[mentoring/attendance permissions]", err);
    return null;
  }
}
