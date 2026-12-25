// The reason step of a check-in - reads and writes (rules in checkInReasons.ts).
//
// Each reason becomes colleges/{c}/attendanceRegularizations/{uid}_{date} (ask REASON, via CHECK_IN), written in the
// check-in's own transaction; the attendance record stays Not Checked Out until the approver decides.
// Cost: one query of the person's records of this month (index facultyId + date desc, already deployed) + one
// getAll of the regularizations for the days found.

import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import { istDateFromParts } from "./istTime";
import { NOT_CHECKED_OUT_REMARK } from "./pendingDay";
import { regularizationId, sendWindow } from "./regularization";
import { approverOf, loadPerson, notifyApprovers, regularizationsCol, rosterRole, type Person } from "./regularizationServer";
import { missedDaysOf, type MissedDay, type RecordLike } from "./checkInReasons";

const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** The person's days still needing a reason before this check-in (none for someone with no approver - the Principal). */
export async function findMissedDays(db: Firestore, collegeId: string, uid: string, todayISO: string): Promise<MissedDay[]> {
  const win = sendWindow(todayISO);
  if (!win) return [];
  const [y, m, d] = win.from.split("-").map(Number);
  // Stored `date` values differ by writer (IST midnight, server-local midnight); a day either side, then judged by the id.
  const lower = new Date(istDateFromParts(y, m, d).getTime() - 2 * 86_400_000);
  const snap = await college(db, collegeId).collection("attendanceRecords")
    .where("facultyId", "==", uid).where("date", ">=", lower).orderBy("date", "desc").get();
  const days = missedDaysOf(snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as Omit<RecordLike, "id">) })), todayISO);
  if (days.length === 0) return [];
  const regs = await db.getAll(...days.map((x) => regularizationsCol(db, collegeId).doc(regularizationId(uid, x.date))));
  return days.filter((_, i) => !regs[i].exists);
}

/** Who sends (null: nobody decides their days, so nothing is asked). Read before the check-in transaction. */
export async function reasonSenderOf(db: Firestore, collegeId: string, uid: string): Promise<Person | null> {
  const p = await loadPerson(db, collegeId, uid);
  return p && approverOf(p) ? p : null;
}

export interface ReasonPending { day: MissedDay; recordRef: DocumentReference; regRef: DocumentReference }

/** Transaction reads (before any write): the days still to be sent - not sent meanwhile, not corrected meanwhile. */
export async function readReasonsInTx(tx: Transaction, db: Firestore, collegeId: string, uid: string, days: MissedDay[], todayISO: string): Promise<ReasonPending[]> {
  if (days.length === 0) return [];
  const refs = days.map((day) => ({
    day,
    recordRef: college(db, collegeId).collection("attendanceRecords").doc(day.recordId),
    regRef: regularizationsCol(db, collegeId).doc(regularizationId(uid, day.date)),
  }));
  const snaps = await tx.getAll(...refs.flatMap((r) => [r.recordRef, r.regRef]));
  return refs.filter((_, i) => {
    const record = snaps[i * 2];
    if (!record.exists || snaps[i * 2 + 1].exists) return false;
    return missedDaysOf([{ id: record.id, ...(record.data() as Omit<RecordLike, "id">) }], todayISO).length === 1;
  });
}

/** Transaction writes: a regularization per day, and the record kept Not Checked Out. Returns what was written. */
export function writeReasonsInTx(tx: Transaction, person: Person, pending: ReasonPending[], reasons: Record<string, string>, now: Date): AttendanceRegularization[] {
  const approver = approverOf(person);
  if (!approver) return [];
  const at = now.toISOString();
  const out: AttendanceRegularization[] = [];
  for (const p of pending) {
    const reason = reasons[p.day.date];
    if (!reason) continue;
    tx.update(p.recordRef, { status: "NOT_CHECKED_OUT", remarks: NOT_CHECKED_OUT_REMARK, missedCheckOut: true, updatedAt: now });
    const doc: AttendanceRegularization = {
      id: p.regRef.id, uid: person.uid, name: person.name, department: person.department, role: rosterRole(person),
      date: p.day.date, kind: "NOT_CHECKED_OUT", checkIn: p.day.checkIn, approver,
      ...(person.officeOnly ? { officeOnly: true } : {}), ...(person.unitRoute ? { unitRoute: person.unitRoute } : {}),
      via: "CHECK_IN", ask: { type: "REASON", reason }, status: "PENDING",
      history: [{ action: "SENT", byUid: person.uid, byName: person.name, at, note: reason }],
      version: 1, createdAt: at, updatedAt: at,
    };
    tx.set(p.regRef, doc);
    out.push(doc);
  }
  return out;
}

/** After the check-in: tell whoever decides (one message for all the days), and audit. Never fails the check-in. */
export async function announceReasons(db: Firestore, collegeId: string, person: Person, sent: AttendanceRegularization[]): Promise<void> {
  if (sent.length === 0) return;
  const list = sent.map((r) => dmy(r.date)).join(", ");
  await notifyApprovers(db, collegeId, sent[0], "Attendance Waiting for You",
    `${person.name || "A faculty member"} did not check out on ${list} and gave a reason. The day stays Not Checked Out until you decide.`);
  await writeAuditLogSafe(db, collegeId, {
    action: "ATTENDANCE_REGULARIZATION_SENT", performedBy: person.uid, performedByName: person.name, targetId: person.uid,
    details: { days: sent.map((r) => r.date), via: "CHECK_IN", unit: person.unitRoute?.unitName ?? null },
  });
}
