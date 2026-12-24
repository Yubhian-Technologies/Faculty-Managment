import { allowsPasskey, selfCheckInMethod } from "@/lib/attendance/passkeys";

// Who has a registered phone (passkey) and since when - for the attendance reports. A person who checks in with their
// phone has no face on file, so a report that looks only at the face would call them "Not Registered". Empty when the
// college's Self Check-In Method is FACE (phones are ignored there, same as `face-registration` GET).
// One read of the college's passkeys (at most one per person), kept 60 s per server instance.
//
// Cost: the whole-college read is for big lists only. One person's month view (attendance, the individual monthly
// report, Management's Principal / VP view) reads just that person's passkeys (phoneRegistrationOf: 1 read, also kept
// 60 s); a list of fewer than LIST_WHOLE_COLLEGE_AT people reads per person (phoneRegistrationsFor). The 23/12/2026
// log showed 712k passkey reads a day, almost all of them the whole college read again for a single person.

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: Map<string, Date | null> }>();
const personCache = new Map<string, { at: number; value: Date | null | undefined }>();
/** From this many people, one read of the whole college's passkeys is cheaper than a query per person. */
export const LIST_WHOLE_COLLEGE_AT = 150;
const fresh = (at: number) => Date.now() - at < TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST;

/** The whole-college map's rule for two passkeys of one person: the earlier date; a date beats none. */
const earlierOf = (prev: Date | null | undefined, at: Date | null): Date | null =>
  prev && at ? (prev < at ? prev : at) : prev ?? at;

const toDate = (v: unknown): Date | null =>
  v instanceof Date ? v : typeof (v as { toDate?: () => Date } | null)?.toDate === "function" ? (v as { toDate: () => Date }).toDate() : null;

export async function phoneRegistrations(db: FirebaseFirestore.Firestore, collegeId: string): Promise<Map<string, Date | null>> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = new Map<string, Date | null>();
  if (allowsPasskey(await selfCheckInMethod(db, collegeId))) {
    const snap = await db.collection("colleges").doc(collegeId).collection("passkeys").select("uid", "createdAt").get();
    for (const d of snap.docs) {
      const p = d.data() as { uid?: string; createdAt?: { toDate?: () => Date } | Date };
      if (!p.uid) continue;
      const at = toDate(p.createdAt);
      const prev = value.get(p.uid);
      value.set(p.uid, earlierOf(prev, at));
    }
  }
  cache.set(collegeId, { at: Date.now(), value });
  return value;
}

/** The earlier of the face and phone registration dates (either may be missing). */
export function earliestRegistration(face: Date | null | undefined, phone: Date | null | undefined): Date | null {
  if (face && phone) return face < phone ? face : phone;
  return face ?? phone ?? null;
}

/**
 * One person's phone registration, read the same way as phoneRegistrations(...).get(uid): undefined = no phone (or the
 * college doesn't use phones), null = a phone with no date recorded, else the earliest passkey's date.
 */
export async function phoneRegistrationOf(db: FirebaseFirestore.Firestore, collegeId: string, uid: string): Promise<Date | null | undefined> {
  if (!uid) return undefined;
  const whole = cache.get(collegeId);
  if (whole && fresh(whole.at)) return whole.value.get(uid);
  const key = `${collegeId}|${uid}`;
  const hit = personCache.get(key);
  if (hit && fresh(hit.at)) return hit.value;
  let value: Date | null | undefined = undefined;
  if (allowsPasskey(await selfCheckInMethod(db, collegeId))) {
    const snap = await db.collection("colleges").doc(collegeId).collection("passkeys").where("uid", "==", uid).select("uid", "createdAt").get();
    for (const d of snap.docs) {
      const at = toDate((d.data() as { createdAt?: unknown }).createdAt);
      // Same rule as the whole-college map: the earlier date; a date beats none.
      value = earlierOf(value, at);
    }
  }
  personCache.set(key, { at: Date.now(), value });
  return value;
}

/** Phone registrations of a list of people: per person below LIST_WHOLE_COLLEGE_AT, else the whole college once. */
export async function phoneRegistrationsFor(db: FirebaseFirestore.Firestore, collegeId: string, uids: string[]): Promise<Map<string, Date | null>> {
  const unique = [...new Set(uids.filter(Boolean))];
  const whole = cache.get(collegeId);
  if (unique.length >= LIST_WHOLE_COLLEGE_AT || (whole && fresh(whole.at))) return phoneRegistrations(db, collegeId);
  const pairs = await Promise.all(unique.map(async (u) => [u, await phoneRegistrationOf(db, collegeId, u)] as const));
  return new Map(pairs.filter((p): p is readonly [string, Date | null] => p[1] !== undefined));
}

/** Tests only. */
export function clearPhoneRegistrationCache(): void { cache.clear(); personCache.clear(); }
