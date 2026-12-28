import type { Firestore } from "firebase-admin/firestore";
import { leavePartOn, type LeaveSpan } from "./leaveDayParts";

export const NO_WORKING_DAY_MESSAGE = "The selected dates are all holidays or Sundays. No leave is needed.";

/** For a back-dated leave: the first past date taken as a whole day on which the person had checked in, or null. */
export async function checkedInDayBefore(
  db: Firestore, collegeId: string, uid: string, fromISO: string, toISO: string, todayISO: string,
  span: Omit<LeaveSpan, "fromDate" | "toDate">,
): Promise<string | null> {
  const records = db.collection("colleges").doc(collegeId).collection("attendanceRecords");
  const from = fromISO.slice(0, 10), to = toISO.slice(0, 10);
  for (let t = Date.parse(`${from}T00:00:00Z`); ; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    if (day > to || day >= todayISO) return null;
    if (leavePartOn({ ...span, fromDate: from, toDate: to }, day) !== "FULL") continue;
    if ((await records.doc(`${uid}_${day}`).get()).data()?.checkIn) return day;
  }
}
