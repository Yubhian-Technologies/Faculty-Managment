// What the leave approval card shows about the requester that the request itself does not carry. Read live, only for
// the approvals queue: designation and Mobile No from their staff record, the balance of the leave type asked for,
// and - when nobody was arranged - how many classes the leave actually touches.
import type { Firestore } from "firebase-admin/firestore";
import { designationLabel } from "@/lib/designations/config";
import { facultyMobileNo } from "@/lib/faculty/mobileNo";
import { BALANCES_COL, balanceDocId, initBalancesForYear } from "@/lib/leave/balanceEngine";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { resolveRequiredPeriods } from "@/lib/leave/periodCoverage";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { resolveLeaveTypes } from "@/lib/leave/resolveLeaveTypes";
import type { LeaveRequest, LeaveTypeFull } from "@/types/leave";

export type ApprovalCardDetails = Pick<LeaveRequest, "requesterDesignation" | "requesterMobileNo" | "leaveBalance" | "classesNotArranged">;

type Contact = Awaited<ReturnType<typeof contactOf>>;
/** One lookup per person / balance however many of their requests the list holds. */
const once = <T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key)!;
};
// A figure that cannot be read is left off the card; the list itself must still load.
const safe = <T>(p: Promise<T>) => p.catch((err) => { console.error("[leave/approvalCard]", err); return undefined; });

async function contactOf(db: Firestore, collegeId: string, uid: string) {
  const college = db.collection("colleges").doc(collegeId);
  for (const sub of ["facultyMembers", "supportingStaff"] as const) {
    const snap = await college.collection(sub).where("userUid", "==", uid).limit(1).get();
    const doc = snap.docs[0];
    if (!doc) continue;
    const rec = doc.data() as { designation?: string; mobileNo?: string; phone?: string };
    return { facultyId: sub === "facultyMembers" ? doc.id : undefined, designation: rec.designation, mobileNo: facultyMobileNo(rec) };
  }
  const user = (await college.collection("users").doc(uid).get()).data() as { designation?: string; phone?: string } | undefined;
  return { facultyId: undefined, designation: user?.designation, mobileNo: facultyMobileNo(user) };
}

async function balanceOf(
  db: Firestore, collegeId: string, request: LeaveRequest, newJoiningYears: number, leaveTypes: LeaveTypeFull[],
) {
  const type = leaveTypes.find((t) => t.code === request.leaveTypeCode);
  if (!type || type.rules.unlimited) return undefined;
  const year = (request.fromDate as unknown as { toDate(): Date }).toDate().getFullYear();
  const profile = await getOrCreateProfile(db, collegeId, request.uid);
  if (!profile) return undefined;
  // Idempotent: a year nobody has looked at yet is set up first, or its carried-forward days would be missing.
  await initBalancesForYear(db, collegeId, request.uid, profile, newJoiningYears, year, [type]);
  const bal = (await BALANCES_COL(collegeId, db).doc(balanceDocId(request.uid, type.code, year)).get()).data() as
    { entitled?: number; used?: number; pending?: number } | undefined;
  if (bal?.entitled === undefined) return undefined;
  // The same figure the requester sees on My Leave: days still being decided (this request too) are already held.
  return { remaining: Math.max(0, bal.entitled - (bal.used ?? 0) - (bal.pending ?? 0)), entitled: bal.entitled };
}

async function classesWithoutCover(db: Firestore, collegeId: string, request: LeaveRequest, facultyId: string | undefined) {
  const arranged = (request.periodSubstitutions?.length ?? 0) + (request.pendingPeriodSubstitutions?.length ?? 0);
  if (arranged > 0 || request.isLongLeave || !facultyId || !request.department) return 0;
  const from = (request.fromDate as unknown as { toDate(): Date }).toDate();
  const to = (request.toDate as unknown as { toDate(): Date }).toDate();
  const holidays = await getHolidayDateKeys(db, collegeId, from, to, request.department);
  const { isHalfDay, halfDaySession, firstDayHalf, lastDayHalf } = request;
  const periods = await resolveRequiredPeriods(db, collegeId, facultyId, from, to, holidays, { isHalfDay, halfDaySession, firstDayHalf, lastDayHalf });
  return periods.length;
}

/** Adds the card's details to every request of one college's list. */
export async function attachCardDetails<T extends LeaveRequest>(db: Firestore, collegeId: string, requests: T[]): Promise<(T & ApprovalCardDetails)[]> {
  if (requests.length === 0) return [];
  const setup = await safe(Promise.all([loadCollegeSettings(db, collegeId), loadGroupLeavePolicy(db)]));
  const leaveTypes = setup ? resolveLeaveTypes(setup[0].leaveTypeRuleOverrides, setup[1]) : [];
  const contacts = new Map<string, Promise<Contact | undefined>>();
  const balances = new Map<string, Promise<ApprovalCardDetails["leaveBalance"]>>();
  return Promise.all(requests.map(async (r) => {
    const contact = await once(contacts, r.uid, () => safe(contactOf(db, collegeId, r.uid)));
    const year = (r.fromDate as unknown as { toDate?: () => Date } | undefined)?.toDate?.().getFullYear();
    const [leaveBalance, classesNotArranged] = await Promise.all([
      setup && year ? once(balances, `${r.uid}|${r.leaveTypeCode}|${year}`, () => safe(balanceOf(db, collegeId, r, setup[0].newJoiningYears, leaveTypes))) : undefined,
      safe(classesWithoutCover(db, collegeId, r, contact?.facultyId)),
    ]);
    return {
      ...r,
      requesterDesignation: contact?.designation ? designationLabel(contact.designation) : undefined,
      requesterMobileNo: contact?.mobileNo,
      leaveBalance,
      // Unknown (the lookup failed) stays unset, so the card never claims "No Classwork" it could not check.
      classesNotArranged: contact ? classesNotArranged : undefined,
    };
  }));
}

/** Designation and Mobile No only - for short permission requests, which hold no balance or class cover. */
export async function attachRequesterContact<T extends { uid: string }>(db: Firestore, collegeId: string, rows: T[]) {
  const contacts = new Map<string, Promise<Contact | undefined>>();
  return Promise.all(rows.map(async (r) => {
    const contact = await once(contacts, r.uid, () => safe(contactOf(db, collegeId, r.uid)));
    return { ...r, requesterDesignation: contact?.designation ? designationLabel(contact.designation) : undefined, requesterMobileNo: contact?.mobileNo };
  }));
}
