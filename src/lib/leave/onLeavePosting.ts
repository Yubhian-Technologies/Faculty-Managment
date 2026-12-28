import type { Firestore } from "firebase-admin/firestore";
import { approvedLeavePartOn } from "./leaveStatusToday";

// A person on approved leave for the whole day (On Duty included) cannot post class attendance for that date. A half
// day leaves them working the other half. Substitutes and HOD corrections are separate paths.
export const ON_LEAVE_POSTING_MESSAGE = "You are on approved leave on this date, so you cannot post class attendance.";

export async function isOnFullDayLeave(db: Firestore, collegeId: string, uid: string, dateISO: string): Promise<boolean> {
  return (await approvedLeavePartOn(db, collegeId, uid, new Date(`${dateISO}T12:00:00+05:30`))) === "FULL";
}
