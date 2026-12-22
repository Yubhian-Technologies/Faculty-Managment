import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { leavePartOn, type LeaveSpan } from "@/lib/leave/leaveDayParts";
import { LEAVE_TYPE_LABELS, type LeaveRequest, type LeaveTypeCode } from "@/types/leave";

export interface LeaveTypeSummary {
  leaveTypeCode: string;
  leaveTypeLabel: string;
}

type LeaveLike = LeaveSpan & {
  id?: string;
  uid?: string;
  leaveTypeCode?: LeaveTypeCode;
  isOtherRequest?: boolean;
  isLateAttendancePenalty?: boolean;
};

/** Maps a leave request (and optional IST date for FN/AN half-day annotation) to a readable type + code. */
export function formatLeaveType(leave: LeaveLike, dateISO?: string): LeaveTypeSummary {
  const code = leave.isOtherRequest && !leave.leaveTypeCode
    ? "OTHER"
    : (leave.leaveTypeCode ?? "OTHER");
  const baseLabel = leave.isOtherRequest && !leave.leaveTypeCode
    ? "Other Leave"
    : (LEAVE_TYPE_LABELS[leave.leaveTypeCode!] ?? leave.leaveTypeCode ?? "Leave");
  const part = dateISO ? leavePartOn(leave, dateISO) : null;
  const partSuffix = part === "FN" || part === "AN" ? ` (${part})` : "";
  return {
    leaveTypeCode: code,
    leaveTypeLabel: `${baseLabel}${partSuffix}`,
  };
}

/** Resolves approved leave type info onto a single-date roster (by leaveApplicationId first, else date overlap). */
export async function attachLeaveTypesToDateRoster<T extends { uid: string; status: string; leaveTypeCode?: string | null; leaveTypeLabel?: string | null }>(
  db: Firestore,
  collegeId: string,
  dateISO: string,
  dayStart: Date,
  roster: T[],
  leaveAppIdByUid?: Map<string, string>,
): Promise<void> {
  if (roster.length === 0) return;

  const col = REQUESTS_COL(collegeId, db);
  const since = new Date(dayStart.getTime() - 24 * 3600e3);
  let snap;
  try {
    snap = await col.where("status", "==", "APPROVED").where("toDate", ">=", since).get();
  } catch (err) {
    if (!(/FAILED_PRECONDITION|requires an index/i.test(String((err as Error)?.message ?? "")) || (err as { code?: number })?.code === 9)) {
      throw err;
    }
    snap = await col.where("status", "==", "APPROVED").get();
  }

  const byId = new Map<string, LeaveLike>();
  const byUid = new Map<string, LeaveLike[]>();
  for (const doc of snap.docs) {
    const req = { id: doc.id, ...(doc.data() as Omit<LeaveRequest, "id">) } as LeaveLike;
    if (req.isLateAttendancePenalty) continue;
    byId.set(doc.id, req);
    if (req.uid) {
      const list = byUid.get(req.uid) ?? [];
      list.push(req);
      byUid.set(req.uid, list);
    }
  }

  for (const entry of roster) {
    const appId = leaveAppIdByUid?.get(entry.uid);
    let matched = appId ? byId.get(appId) : undefined;
    if (!matched) {
      const candidates = byUid.get(entry.uid) ?? [];
      matched = candidates.find((c) => leavePartOn(c, dateISO) !== null);
    }
    if (matched) {
      const formatted = formatLeaveType(matched, dateISO);
      entry.leaveTypeCode = formatted.leaveTypeCode;
      entry.leaveTypeLabel = formatted.leaveTypeLabel;
    } else if (entry.status === "ON_LEAVE") {
      entry.leaveTypeCode = null;
      entry.leaveTypeLabel = "Leave";
    }
  }
}

/** Attaches leaveTypeCode/leaveTypeLabel onto monthly AttendanceRecords whenever any day is ON_LEAVE. */
export async function attachLeaveTypesToMonthlyRecords<T extends { date: unknown; status: string; leaveApplicationId?: string }>(
  db: Firestore,
  collegeId: string,
  facultyId: string,
  records: T[],
): Promise<(T & { leaveTypeCode?: string | null; leaveTypeLabel?: string | null })[]> {
  if (!records.some((r) => r.status === "ON_LEAVE")) return records;

  const snap = await REQUESTS_COL(collegeId, db)
    .where("uid", "==", facultyId)
    .where("status", "==", "APPROVED")
    .get();

  const leaves: LeaveLike[] = [];
  const byId = new Map<string, LeaveLike>();
  for (const doc of snap.docs) {
    const req = { id: doc.id, ...(doc.data() as Omit<LeaveRequest, "id">) } as LeaveLike;
    if (req.isLateAttendancePenalty) continue;
    leaves.push(req);
    byId.set(doc.id, req);
  }

  return records.map((rec) => {
    const d = toAttendanceDate(rec.date);
    const dateISO = d ? istDateKey(d) : undefined;
    let matched = rec.leaveApplicationId ? byId.get(rec.leaveApplicationId) : undefined;
    if (!matched && dateISO && rec.status === "ON_LEAVE") {
      matched = leaves.find((l) => leavePartOn(l, dateISO) !== null);
    }
    if (!matched) return rec;
    const formatted = formatLeaveType(matched, dateISO);
    return { ...rec, ...formatted };
  });
}
