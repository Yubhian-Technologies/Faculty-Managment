// Forgot Check-Out - reads and writes (rules in forgotCheckOut.ts).
//
// Data: colleges/{c}/forgotCheckOuts/{recordId} (one per person per day; the id is the attendance record's own, so a day
// is sent once), and `forgotCheckOut` + `missedCheckOut` on the attendance record itself (what the reports show).
// Cost: one query of the person's records of this month at check-in (index facultyId + date, already deployed).

import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { dmy } from "@/lib/utils";
import { getDepartmentHeadUids, notify, notifyRole } from "@/lib/notify";
import type { UnitRoute } from "@/types/functionalUnit";
import { attendancePageFor } from "./attendancePermissionAccess";
import { istDateFromParts } from "./istTime";
import {
  FORGOT_COLLECTION, FORGOT_PENDING_REMARK, approverKindOf, canDecideForgot, canSeeForgot, forgotWindowStart, missedDaysOf,
  recordUpdateFor, type ForgotCheckOutMark, type ForgotDecider, type ForgotStatus, type ForgotTarget, type MissedDay, type RecordLike,
} from "./forgotCheckOut";

type Db = Firestore;

export interface ForgotCheckOutRequest {
  uid: string;
  name: string;
  department: string;
  /** "HOD" for an HOD seat, else the login role (at the time it was sent). */
  role: string;
  officeOnly: boolean;
  unitRoute: UnitRoute | null;
  date: string;
  checkIn: string;
  reason: string;
  status: ForgotStatus;
  submittedAt: Date;
  decidedByUid?: string;
  decidedByName?: string;
  decidedAt?: Date;
  remark?: string;
  updatedAt: Date;
}

export interface ForgotRow extends Omit<ForgotCheckOutRequest, "submittedAt" | "decidedAt" | "updatedAt" | "unitRoute"> {
  id: string;
  submittedAt: string | null;
  decidedAt: string | null;
  unitName: string | null;
  canDecide: boolean;
}

const college = (db: Db, c: string) => db.collection("colleges").doc(c);
const forgotCol = (db: Db, c: string) => college(db, c).collection(FORGOT_COLLECTION);

/** This month's days (before today) the person checked in on and never checked out, with no reason sent yet. */
export async function findMissedDays(db: Db, collegeId: string, uid: string, todayISO: string): Promise<MissedDay[]> {
  const from = forgotWindowStart(todayISO);
  const [y, m, d] = from.split("-").map(Number);
  // Stored `date` values differ by writer (IST midnight, server-local midnight); a day either side, then judged by the id.
  const lower = new Date(istDateFromParts(y, m, d).getTime() - 2 * 86_400_000);
  const snap = await college(db, collegeId).collection("attendanceRecords")
    .where("facultyId", "==", uid).where("date", ">=", lower).orderBy("date", "desc").get();
  return missedDaysOf(snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as Omit<RecordLike, "id">) })), todayISO);
}

export interface ForgotPerson { uid: string; name: string; department: string; role: string; officeOnly: boolean; unitRoute: UnitRoute | null }

/** Who the requests are from (role, office-only, unit route) - read once, before the check-in transaction. */
export async function forgotPersonOf(db: Db, collegeId: string, uid: string): Promise<ForgotPerson> {
  const [userSnap, officeOnly, unitRoute] = await Promise.all([
    college(db, collegeId).collection("users").doc(uid).get(),
    officeOnlySetOrNone(db, collegeId),
    resolveUnitRoute(db, collegeId, uid).catch(() => null),
  ]);
  const u = (userSnap.data() ?? {}) as { name?: string; department?: string; role?: string; seatRoles?: string[] };
  return {
    uid, name: u.name ?? "", department: u.department ?? "",
    role: u.seatRoles?.includes("HOD") ? "HOD" : (u.role ?? ""),
    officeOnly: officeOnly.uids.has(uid), unitRoute,
  };
}

export interface ForgotPending { day: MissedDay; recordRef: DocumentReference; requestRef: DocumentReference }

/** Transaction reads (before any write): the days still to be sent - not sent meanwhile, not corrected meanwhile. */
export async function readForgotInTx(tx: Transaction, db: Db, collegeId: string, days: MissedDay[], todayISO: string): Promise<ForgotPending[]> {
  if (days.length === 0) return [];
  const refs = days.map((day) => ({
    day,
    recordRef: college(db, collegeId).collection("attendanceRecords").doc(day.recordId),
    requestRef: forgotCol(db, collegeId).doc(day.recordId),
  }));
  const snaps = await tx.getAll(...refs.flatMap((r) => [r.recordRef, r.requestRef]));
  return refs.filter((r, i) => {
    const record = snaps[i * 2];
    const request = snaps[i * 2 + 1];
    if (!record.exists || request.exists) return false;
    return missedDaysOf([{ id: record.id, ...(record.data() as Omit<RecordLike, "id">) }], todayISO).length === 1;
  });
}

/** Transaction writes: the request + the record (closed Absent, tagged waiting). */
export function writeForgotInTx(tx: Transaction, person: ForgotPerson, pending: ForgotPending[], reasons: Record<string, string>, now: Date): void {
  for (const p of pending) {
    const reason = reasons[p.day.date];
    if (!reason) continue;
    const mark: ForgotCheckOutMark = { status: "PENDING", reason, submittedAt: now };
    tx.update(p.recordRef, { status: "ABSENT", remarks: FORGOT_PENDING_REMARK, missedCheckOut: true, forgotCheckOut: mark, updatedAt: now });
    const request: ForgotCheckOutRequest = {
      uid: person.uid, name: person.name, department: person.department, role: person.role, officeOnly: person.officeOnly,
      unitRoute: person.unitRoute, date: p.day.date, checkIn: p.day.checkIn, reason, status: "PENDING", submittedAt: now, updatedAt: now,
    };
    tx.set(p.requestRef, request);
  }
}

const targetOf = (r: Pick<ForgotCheckOutRequest, "uid" | "role" | "department" | "officeOnly" | "unitRoute">): ForgotTarget => ({
  uid: r.uid, role: r.role, department: r.department, officeOnly: r.officeOnly, unitRouted: !!r.unitRoute,
});

/** After the check-in: tell whoever decides, and audit. Never fails the check-in. */
export async function announceForgot(db: Db, collegeId: string, person: ForgotPerson, days: { date: string; reason: string }[]): Promise<void> {
  if (days.length === 0) return;
  const list = days.map((d) => dmy(d.date)).join(", ");
  const title = "Forgot Check-Out";
  const message = `${person.name || "A faculty member"} did not check out on ${list} and gave a reason. The day stays Absent until you decide.`;
  try {
    const kind = approverKindOf(targetOf(person));
    if (kind === "UNIT_HEAD" && person.unitRoute) {
      await notify(db, person.unitRoute.headCollegeId, person.unitRoute.headUid, "FORGOT_CHECKOUT", title, message, "/functional-units/attendance?tab=forgot");
    } else if (kind === "HOD") {
      const uids = (await getDepartmentHeadUids(db, collegeId, person.department)).filter((u) => u !== person.uid);
      if (uids.length > 0) {
        await Promise.all(uids.map((u) => notify(db, collegeId, u, "FORGOT_CHECKOUT", title, message, "/hod/faculty-attendance?tab=forgot")));
      } else {
        await notifyRole(db, collegeId, "PRINCIPAL", "FORGOT_CHECKOUT", title, message, "/principal/attendance-report?tab=forgot");
      }
    } else if (kind === "OFFICE") {
      await notifyRole(db, collegeId, "COLLEGE_OFFICE", "FORGOT_CHECKOUT", title, message, "/college-office/staff-attendance");
    } else {
      await Promise.all([
        notifyRole(db, collegeId, "PRINCIPAL", "FORGOT_CHECKOUT", title, message, "/principal/attendance-report?tab=forgot"),
        ...(person.role === "PRINCIPAL" ? [] : [notifyRole(db, collegeId, "VICE_PRINCIPAL", "FORGOT_CHECKOUT", title, message, "/principal/attendance-report?tab=forgot")]),
      ]);
    }
  } catch (e) {
    console.error("[forgot-check-out] notify failed", e);
  }
  await writeAuditLogSafe(db, collegeId, {
    action: "FORGOT_CHECKOUT_REASON_SENT", performedBy: person.uid, performedByName: person.name, targetId: person.uid,
    details: { days: days.map((d) => d.date), unit: person.unitRoute?.unitName ?? null },
  });
}

const iso = (v: unknown): string | null => {
  if (!v) return null;
  if (typeof (v as { toDate?: () => Date }).toDate === "function") return (v as { toDate: () => Date }).toDate().toISOString();
  return v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null;
};

export function toRow(id: string, r: ForgotCheckOutRequest, canDecide: boolean): ForgotRow {
  const { submittedAt, decidedAt, updatedAt, unitRoute, ...rest } = r;
  void updatedAt;
  return { ...rest, id, submittedAt: iso(submittedAt), decidedAt: iso(decidedAt), unitName: unitRoute?.unitName ?? null, canDecide };
}

/** The decider's scope (HOD: own departments + sub-departments). */
export async function deciderOf(db: Db, collegeId: string, session: { uid: string; role: string }): Promise<ForgotDecider> {
  if (session.role !== "HOD") return { uid: session.uid, role: session.role };
  const scope = await getHodDepartmentScope(db, collegeId, session.uid);
  return { uid: session.uid, role: "HOD", departments: facultyManageableDepartmentNames(scope) };
}

const DECIDED_DAYS = 60;

/** Waiting requests + those decided in the last 60 days that the caller may see. */
export async function listForgot(db: Db, collegeId: string, decider: ForgotDecider, now = new Date()): Promise<ForgotRow[]> {
  const since = new Date(now.getTime() - DECIDED_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [waiting, recent] = await Promise.all([
    forgotCol(db, collegeId).where("status", "==", "PENDING").get(),
    forgotCol(db, collegeId).where("date", ">=", since).get(),
  ]);
  const seen = new Map<string, ForgotRow>();
  for (const doc of [...waiting.docs, ...recent.docs]) {
    if (seen.has(doc.id)) continue;
    const r = doc.data() as ForgotCheckOutRequest;
    const t = targetOf(r);
    if (!canSeeForgot(decider, t)) continue;
    seen.set(doc.id, toRow(doc.id, r, r.status === "PENDING" && canDecideForgot(decider, t)));
  }
  return [...seen.values()].sort((a, b) =>
    a.canDecide === b.canDecide ? b.date.localeCompare(a.date) || a.name.localeCompare(b.name) : a.canDecide ? -1 : 1);
}

export class ForgotError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/**
 * Accept / reject one request. `authorize` says whether this decider may decide it (college roles: canDecideForgot;
 * the unit head: canDecideUnitRoute). The record and the request change in one transaction.
 */
export async function decideForgot(
  db: Db, collegeId: string, id: string,
  by: { uid: string; name: string },
  input: { accept: boolean; remark: string },
  authorize: (r: ForgotCheckOutRequest) => boolean | Promise<boolean>,
  now = new Date(),
): Promise<ForgotCheckOutRequest> {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new ForgotError("Request not found. It may have been deleted.", 404);
  const requestRef = forgotCol(db, collegeId).doc(id);
  const first = await requestRef.get();
  if (!first.exists) throw new ForgotError("Request not found. It may have been deleted.", 404);
  const firstData = first.data() as ForgotCheckOutRequest;
  if (firstData.uid === by.uid) throw new ForgotError("Your own day can't be decided by you.", 403);
  if (!(await authorize(firstData))) throw new ForgotError("You do not have access to this request.", 403);
  const recordRef = college(db, collegeId).collection("attendanceRecords").doc(id);
  const decided = await db.runTransaction(async (tx) => {
    const [reqSnap, recSnap] = await tx.getAll(requestRef, recordRef);
    const r = reqSnap.data() as ForgotCheckOutRequest | undefined;
    if (!r) throw new ForgotError("Request not found. It may have been deleted.", 404);
    if (r.status !== "PENDING") throw new ForgotError("This request has already been decided.", 409);
    const status: ForgotStatus = input.accept ? "ACCEPTED" : "REJECTED";
    const update = { status, decidedByUid: by.uid, decidedByName: by.name, decidedAt: now, updatedAt: now, ...(input.remark ? { remark: input.remark } : {}) };
    tx.update(requestRef, update);
    if (recSnap.exists) {
      const rec = recSnap.data() as { status?: string; checkOut?: string | null; forgotCheckOut?: ForgotCheckOutMark };
      const mark = rec.forgotCheckOut ?? { status: "PENDING" as const, reason: r.reason, submittedAt: now };
      tx.update(recordRef, recordUpdateFor(rec, input.accept, by.name, input.remark, mark, now));
    }
    return { ...r, ...update };
  });
  try {
    await notify(
      db, collegeId, decided.uid, "FORGOT_CHECKOUT",
      input.accept ? "Forgot Check-Out Accepted" : "Forgot Check-Out Not Accepted",
      input.accept
        ? `${by.name} accepted your reason for ${dmy(decided.date)}. The day is now Present.`
        : `${by.name} did not accept your reason for ${dmy(decided.date)}. The day stays Absent: ${input.remark}`,
      attendancePageFor(decided.role),
    );
  } catch (e) {
    console.error("[forgot-check-out] notify failed", e);
  }
  await writeAuditLogSafe(db, collegeId, {
    action: input.accept ? "FORGOT_CHECKOUT_ACCEPTED" : "FORGOT_CHECKOUT_REJECTED", performedBy: by.uid, performedByName: by.name, targetId: decided.uid,
    details: { date: decided.date, name: decided.name, remark: input.remark || null, unit: decided.unitRoute?.unitName ?? null },
  });
  return decided;
}
