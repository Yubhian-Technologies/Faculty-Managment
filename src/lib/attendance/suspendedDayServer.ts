import type { Firestore } from "firebase-admin/firestore";
import { personDays, suspendedDayRule, SUSPENDED_COLLECTION, type PersonDay, type SuspendedDay } from "./suspendedDay";

const daysRef = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection(SUSPENDED_COLLECTION);

/** Every suspended day of the college (a few documents a year). A failed read = none, so nothing else changes. */
export async function loadSuspendedDays(db: Firestore, collegeId: string): Promise<SuspendedDay[]> {
  try {
    const snap = await daysRef(db, collegeId).get();
    return snap.docs.map((d) => d.data() as SuspendedDay).filter((d) => !!d.date);
  } catch {
    return [];
  }
}

export async function suspendedDayOn(db: Firestore, collegeId: string, dateKey: string): Promise<SuspendedDay | null> {
  try {
    const snap = await daysRef(db, collegeId).doc(dateKey).get();
    return snap.exists ? (snap.data() as SuspendedDay) : null;
  } catch {
    return null;
  }
}

/** `suspendedDayRule` for this person on `dateKey` (one read). */
export async function suspendedRuleOn(db: Firestore, collegeId: string, dateKey: string, uid: string) {
  return suspendedDayRule(await suspendedDayOn(db, collegeId, dateKey), uid);
}

/** This person's rule on `dateKey`, or null when the day is normal for them. */
export async function personDayOn(db: Firestore, collegeId: string, dateKey: string, uid: string): Promise<PersonDay | null> {
  const day = await suspendedDayOn(db, collegeId, dateKey);
  return day ? personDays([day], uid).get(dateKey) ?? null : null;
}
