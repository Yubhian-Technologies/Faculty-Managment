import { allowsPasskey, selfCheckInMethod } from "@/lib/attendance/passkeys";

// Who has a registered phone (passkey) and since when - for the attendance reports. A person who checks in with their
// phone has no face on file, so a report that looks only at the face would call them "Not Registered". Empty when the
// college's Self Check-In Method is FACE (phones are ignored there, same as `face-registration` GET).
// One read of the college's passkeys (at most one per person), kept 60 s per server instance.

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: Map<string, Date | null> }>();

export async function phoneRegistrations(db: FirebaseFirestore.Firestore, collegeId: string): Promise<Map<string, Date | null>> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = new Map<string, Date | null>();
  if (allowsPasskey(await selfCheckInMethod(db, collegeId))) {
    const snap = await db.collection("colleges").doc(collegeId).collection("passkeys").select("uid", "createdAt").get();
    for (const d of snap.docs) {
      const p = d.data() as { uid?: string; createdAt?: { toDate?: () => Date } | Date };
      if (!p.uid) continue;
      const at = p.createdAt instanceof Date ? p.createdAt : p.createdAt?.toDate?.() ?? null;
      const prev = value.get(p.uid);
      value.set(p.uid, prev && at ? (prev < at ? prev : at) : prev ?? at);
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
