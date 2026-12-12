import type { Firestore, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";

// The two reads the "today" dashboards used to make for the WHOLE college on every load, however small the viewer's
// scope (an HOD read every department's sessions and every approved leave ever taken, then filtered in memory).
// Each is now limited to what the viewer can see; both fall back to the old read if the database refuses the
// narrower query (an index not deployed yet), so a dashboard never breaks over it.

type Docs = { docs: QueryDocumentSnapshot[] };
const IN_LIMIT = 30;
const chunk = <T,>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const isMissingIndex = (err: unknown) => (err as { code?: number })?.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String((err as Error)?.message ?? ""));
let warned = false;
const warnOnce = (what: string, err: unknown) => {
  if (warned) return;
  warned = true;
  console.error(`[dashboardReads] ${what}: narrower query refused, using the wide read until the index is deployed`, (err as Error)?.message);
};

/** SUBMITTED sessions of `today`: the college's, or only those of `sectionIds` (an HOD's classes). */
export async function sessionsOfDay(db: Firestore, collegeId: string, today: string, sectionIds: string[] | null): Promise<Docs> {
  const sessions = db.collection("colleges").doc(collegeId).collection("studentAttendance");
  const wide = () => sessions.where("date", "==", today).where("status", "==", "SUBMITTED").get();
  if (sectionIds === null) return wide();
  if (sectionIds.length === 0) return { docs: [] };
  try {
    const parts = await Promise.all(chunk(sectionIds, IN_LIMIT).map((ids) =>
      sessions.where("status", "==", "SUBMITTED").where("sectionId", "in", ids).where("date", "==", today).get()));
    return { docs: parts.flatMap((p) => p.docs) };
  } catch (err) {
    if (!isMissingIndex(err)) throw err;
    warnOnce("sessions", err);
    return wide();
  }
}

/**
 * Approved leave that can matter today. An HOD: their departments' only. The whole college: leave that has not ended
 * yet (needs the (status, toDate) index in firestore.indexes.json), instead of every approved leave since the start.
 * Callers still test each request against the day exactly.
 */
export async function approvedLeaveForDay(db: Firestore, collegeId: string, today: string, departments: string[] | null): Promise<Docs> {
  const col = REQUESTS_COL(collegeId, db);
  const wide = () => col.where("status", "==", "APPROVED").get();
  try {
    if (departments !== null) {
      if (departments.length === 0) return { docs: [] };
      const parts = await Promise.all(chunk(departments, IN_LIMIT).map((d) => col.where("department", "in", d).where("status", "==", "APPROVED").get()));
      return { docs: parts.flatMap((p) => p.docs) };
    }
    // A day of margin each side: the exact IST-day test is made by the caller.
    const since = new Date(new Date(`${today}T00:00:00+05:30`).getTime() - 24 * 3600e3);
    return await col.where("status", "==", "APPROVED").where("toDate", ">=", since).get();
  } catch (err) {
    if (!isMissingIndex(err)) throw err;
    warnOnce("leave", err);
    return wide();
  }
}
