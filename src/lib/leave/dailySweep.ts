import type { Firestore } from "firebase-admin/firestore";
import { istDateKey, istMidnightUTC, getISTParts } from "@/lib/attendance/istTime";
import { closeMissedCheckouts, toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { invalidateClassAdjustmentCache } from "@/lib/classAdjustments/inForce";
import { notifyFaculty, describe } from "@/lib/classAdjustments/server";
import { legDateOf, slotLockId } from "@/lib/classAdjustments/rules";
import { notify } from "@/lib/notify";
import { notifyPendingApprover } from "./adjustmentRequests";
import { decideByText } from "./approvalWaiting";
import { expireStaleLeaves, isExpiredPending, lastDecisionDay, PENDING_LEAVE_STATUSES } from "./expiry";
import type { ClassAdjustment } from "@/types/classAdjustment";
import type { LeaveRequest } from "@/types/leave";

// What must happen whether or not anyone opens a screen (api/cron/leave-daily, a few times a day; idempotent):
//   - remind whoever has to act on a leave request on the day before, and on the day, it expires;
//   - expire undecided leave requests;
//   - close past days with a check-in and no check-out;
//   - close class adjustment requests nobody answered before their date.

/** How far back a day with no check-out is still picked up. */
const CHECKOUT_LOOKBACK_DAYS = 7;
/** No reminders in the night. */
const REMIND_FROM_HOUR = 7;

const DAY_MS = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** True on the two days a waiting request is reminded about. */
export function isReminderDay(lastDay: string, todayISO: string): boolean {
  return !!lastDay && (todayISO === lastDay || todayISO === addDays(lastDay, -1));
}

async function sendReminders(db: Firestore, collegeId: string, now: Date): Promise<number> {
  const hour = getISTParts(now).hour;
  if (hour < REMIND_FROM_HOUR) return 0;
  const today = istDateKey(now);
  const key = `${today}|${hour < 12 ? "AM" : "PM"}`;
  const snap = await db.collection("colleges").doc(collegeId).collection("leaveRequests")
    .where("status", "in", [...PENDING_LEAVE_STATUSES]).get();
  let sent = 0;
  for (const d of snap.docs) {
    const r = { id: d.id, ...d.data() } as LeaveRequest & { reminderKey?: string };
    if (r.reminderKey === key || isExpiredPending(r, today) || !isReminderDay(lastDecisionDay(r), today)) continue;
    const waitingOnSubstitute = r.status === "PENDING_ACCEPTANCE";
    const status = waitingOnSubstitute ? r.postAcceptanceStatus : r.status;
    if (status) {
      await notifyPendingApprover(db, collegeId, status, r, {
        title: "Reminder: Leave Request Awaiting Approval",
        ...(waitingOnSubstitute ? { note: "The substitutes have not accepted yet." } : {}),
      });
    }
    if (waitingOnSubstitute) {
      const by = decideByText(r.fromDate, r.createdAt);
      for (const a of r.adjustmentRequests ?? []) {
        if (a.status !== "PENDING") continue;
        await notify(db, collegeId, a.assigneeUid, "LEAVE_PENDING_APPROVAL", "Reminder: Substitute Request Waiting",
          `${r.employeeName} is waiting for your answer. The leave request expires if not decided by ${by}.`);
      }
      await notify(db, collegeId, r.uid, "LEAVE_PENDING_APPROVAL", "Reminder: Leave Not Yet Approved",
        `Your leave request is still waiting for a substitute to accept. It expires if not decided by ${by}.`);
    }
    // updatedAt is left alone: approvers' optimistic-concurrency check reads it.
    await d.ref.update({ reminderKey: key });
    sent++;
  }
  return sent;
}

async function closeCheckouts(db: Firestore, collegeId: string, now: Date): Promise<number> {
  const end = istMidnightUTC(now);
  const start = new Date(end.getTime() - CHECKOUT_LOOKBACK_DAYS * DAY_MS);
  const snap = await db.collection("colleges").doc(collegeId).collection("attendanceRecords")
    .where("date", ">=", start).where("date", "<", end).get();
  const records = snap.docs.map((d) => {
    const data = d.data() as { date?: unknown; status: string; checkIn?: string; checkOut?: string };
    return { ...data, ref: d.ref, resolvedDate: toAttendanceDate(data.date) };
  });
  const open = records.filter((r) => r.status === "PRESENT" && !!r.checkIn && !r.checkOut).length;
  await closeMissedCheckouts(db, records);
  return open;
}

export async function closeUnansweredAdjustments(db: Firestore, collegeId: string, now: Date): Promise<number> {
  const today = istDateKey(now);
  const college = db.collection("colleges").doc(collegeId);
  const snap = await college.collection("classAdjustments").where("status", "==", "PENDING").get();
  let closed = 0;
  for (const d of snap.docs) {
    const a = d.data() as ClassAdjustment;
    // `date` is the earliest day of the adjustment: once ANY leg's day has passed it can no longer be accepted.
    if (a.date >= today) continue;
    const done = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(d.ref)).data() as ClassAdjustment | undefined;
      if (cur?.status !== "PENDING") return false;
      tx.update(d.ref, { status: "CANCELLED", cancelledAt: now, cancelledByName: "System", cancelReason: "Not answered before its date.", updatedAt: now });
      for (const l of a.legs) tx.delete(college.collection("classAdjustmentLocks").doc(slotLockId(legDateOf(a, l), l)));
      return true;
    });
    if (!done) continue;
    closed++;
    await notifyFaculty(db, collegeId, a.requesterFacultyId, "CLASS_ADJUSTMENT_CANCELLED", "Class adjustment not answered",
      `${a.counterpartName} did not answer before the date: ${describe(a)}. The class stayed with you.`);
  }
  if (closed) invalidateClassAdjustmentCache(collegeId);
  return closed;
}

export async function runLeaveDailySweep(db: Firestore, now: Date = new Date()) {
  const colleges = await db.collection("colleges").get();
  const report = { reminded: 0, expired: 0, checkoutsClosed: 0, adjustmentsClosed: 0, failedColleges: [] as string[] };
  for (const c of colleges.docs) {
    try {
      report.expired += await expireStaleLeaves(db, c.id, { force: true });
      report.reminded += await sendReminders(db, c.id, now);
      report.checkoutsClosed += await closeCheckouts(db, c.id, now);
      report.adjustmentsClosed += await closeUnansweredAdjustments(db, c.id, now);
    } catch (err) {
      console.error("[leave/dailySweep]", c.id, err);
      report.failedColleges.push(c.id);
    }
  }
  return report;
}
