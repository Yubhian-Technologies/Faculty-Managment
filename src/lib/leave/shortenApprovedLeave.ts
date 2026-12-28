import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { getWorkingDayWeightsForRole } from "@/lib/attendance/workingDays";
import { revokeFutureLeaveFromAttendance } from "./attendanceSync";
import { transitionLeaveRequest } from "./decisionTx";
import { getHolidayDateKeys } from "./holidaysCount";
import { lastTakenDate, shortenLeave } from "./partialCancel";
import { notifySubstitutesLeaveRevoked } from "./periodCoverage";
import { LEAVE_TYPE_SEED } from "./seedData";
import type { UserRole } from "@/types/core";
import type { LeaveRequest } from "@/types/leave";

export const ALL_TAKEN_MESSAGE = "Every day of this leave has already been taken, so it can no longer be cancelled or revoked.";

/**
 * Cancel / revoke of an approved leave already under way (lib/leave/partialCancel.ts). "NONE" = no day taken yet, so
 * the caller cancels it whole; "ALL" = nothing left to give back; "SHORTENED" = done here.
 */
export async function shortenApprovedLeave(
  db: Firestore, collegeId: string, req: LeaveRequest,
  by: { byUid: string; byName: string; reason: string; verb: "cancelled" | "revoked" },
  now: Date = new Date(),
): Promise<{ kind: "NONE" } | { kind: "ALL" } | { kind: "SHORTENED"; toISO: string; releaseDays: number; totalDays: number }> {
  const takenTo = lastTakenDate(req, istDateKey(now), istTimeHHMM(now));
  if (!takenTo) return { kind: "NONE" };
  const from = (req.fromDate as unknown as { toDate(): Date }).toDate();
  const to = (req.toDate as unknown as { toDate(): Date }).toDate();
  const role = (await db.collection("colleges").doc(collegeId).collection("users").doc(req.uid).get()).data()?.role as UserRole | undefined;
  const [holidays, weights] = await Promise.all([
    getHolidayDateKeys(db, collegeId, from, to, req.department),
    getWorkingDayWeightsForRole(db, collegeId, from, to, role ?? "PANEL_MEMBER"),
  ]);
  const cut = shortenLeave(req, takenTo, holidays, weights);
  if (cut === "NONE") return { kind: "NONE" };
  if (cut === "ALL") return { kind: "ALL" };

  const type = req.leaveTypeCode ? LEAVE_TYPE_SEED.find((t) => t.code === req.leaveTypeCode) : undefined;
  const subs = req.periodSubstitutions ?? [];
  await transitionLeaveRequest({
    db, collegeId, id: req.id,
    expected: { status: req.status, updatedAt: req.updatedAt },
    balance: req.leaveTypeCode && type && !type.rules.unlimited && cut.releaseDays > 0
      ? { kind: "RELEASE_APPROVAL", uid: req.uid, code: req.leaveTypeCode, year: from.getFullYear(), days: cut.releaseDays }
      : undefined,
    buildUpdate: () => ({
      toDate: new Date(cut.toISO),
      totalDays: cut.totalDays,
      lopDays: cut.lopDays,
      isHalfDay: cut.isHalfDay,
      halfDaySession: cut.halfDaySession ?? FieldValue.delete(),
      firstDayHalf: cut.firstDayHalf ?? FieldValue.delete(),
      lastDayHalf: FieldValue.delete(),
      periodSubstitutions: subs.filter((p) => p.date <= cut.toISO),
      shortened: { originalToDate: to, originalTotalDays: req.totalDays, byUid: by.byUid, byName: by.byName, reason: by.reason, at: now },
      updatedAt: now,
    }),
  });
  const nextDay = new Date(Date.parse(`${cut.toISO}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  await revokeFutureLeaveFromAttendance(db, collegeId, req, req.id, nextDay);
  await notifySubstitutesLeaveRevoked(db, collegeId, { ...req, periodSubstitutions: subs.filter((p) => p.date > cut.toISO) }, by.verb);
  return { kind: "SHORTENED", toISO: cut.toISO, releaseDays: cut.releaseDays, totalDays: cut.totalDays };
}
