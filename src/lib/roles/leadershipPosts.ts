import type { Firestore } from "firebase-admin/firestore";
import { leadershipPostTitle } from "@/lib/roles/seatRoles";
import type { RoleSeat } from "@/types/roleSeats";

// Vice Chancellor, Pro Vice Chancellor and Registrar: seats with role PRINCIPAL (lib/roles/seatRoles.ts). The holders pass
// every Principal guard; the two questions below are where they still differ from "the Principal".

const seatsOf = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("roleSeats");

/** The leadership post this login holds, or null. A holder's own leave and permissions are approved on submission. */
export async function leadershipPostOf(db: Firestore, collegeId: string, uid: string): Promise<string | null> {
  const snap = await seatsOf(db, collegeId).where("holderUid", "==", uid).get();
  for (const d of snap.docs) {
    const s = d.data() as RoleSeat;
    const title = s.isActive !== false && s.role === "PRINCIPAL" ? leadershipPostTitle(s.label) : null;
    if (title) return title;
  }
  return null;
}

/** Logins that are Principal-level ONLY through a leadership post - left out wherever "the Principal" means that one person. */
export async function postOnlyHolderUids(db: Firestore, collegeId: string): Promise<Set<string>> {
  const snap = await seatsOf(db, collegeId).where("role", "==", "PRINCIPAL").get();
  const posts = new Set<string>();
  const principals = new Set<string>();
  for (const d of snap.docs) {
    const s = d.data() as RoleSeat;
    if (s.isActive === false || !s.holderUid) continue;
    (leadershipPostTitle(s.label) ? posts : principals).add(s.holderUid);
  }
  return new Set([...posts].filter((uid) => !principals.has(uid)));
}
