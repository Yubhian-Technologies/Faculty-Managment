import type { Query, QuerySnapshot } from "firebase-admin/firestore";

/**
 * One month of `attendanceRecords` for a query that already picks the people (`facultyId ==` or `in`).
 *
 * The monthly reports used to read each person's WHOLE history and keep only the month in memory - about 250 documents a
 * person a year, so a college report read tens of thousands of documents for a few thousand it shows. The date range uses the
 * existing (facultyId, date) index. Every record in both colleges stores `date` as a Timestamp (checked 22/12/2026), which the
 * range needs; if the database refuses the bounded query (an index missing in another project), the old whole-history read
 * runs instead, so a report never fails because of this.
 */
// After a refusal the bounded read is not tried again for a while: until the index is deployed every call would otherwise
// make a failing request first and write an error line. Deploying the index (firebase deploy --only firestore:indexes)
// makes the next attempt, after RETRY_AFTER_MS, succeed.
const RETRY_AFTER_MS = 10 * 60_000;
let refusedAt = 0;

export async function getMonthRecords(base: Query, monthStart: Date, monthEnd: Date, now = Date.now()): Promise<QuerySnapshot> {
  if (now - refusedAt < RETRY_AFTER_MS) return base.get();
  try {
    return await base.where("date", ">=", monthStart).where("date", "<", monthEnd).get();
  } catch (err) {
    refusedAt = now;
    console.error("[attendance] month range read refused (is the attendanceRecords facultyId + date index deployed?), reading the whole history", err);
    return base.get();
  }
}
