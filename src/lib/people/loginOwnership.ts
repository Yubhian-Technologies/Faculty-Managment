import type { Firestore } from "firebase-admin/firestore";

// May deleting a faculty / supporting staff record also remove the login its `userUid` points at?
// Only when that login is plainly this person's: an ordinary faculty / staff login of this college that no other
// record, seat or department head uses. Anything else is left alone - the record is deleted, the login stays.
// The record alone is never proof: `userUid` was once editable, so it could name anybody's account.

const PLAIN_ROLES = ["PANEL_MEMBER", "COLLEGE_STAFF"];
const PEOPLE = ["facultyMembers", "supportingStaff"] as const;

export async function mayRemoveLogin(
  db: Firestore,
  collegeId: string,
  uid: string,
  record: { collection: (typeof PEOPLE)[number]; id: string },
): Promise<boolean> {
  const college = db.collection("colleges").doc(collegeId);
  const [login, system, seats, headed, ...linked] = await Promise.all([
    college.collection("users").doc(uid).get(),
    db.collection("systemUsers").doc(uid).get(),
    college.collection("roleSeats").where("holderUid", "==", uid).limit(1).get(),
    college.collection("departments").where("hodUid", "==", uid).limit(1).get(),
    ...PEOPLE.map((name) => college.collection(name).where("userUid", "==", uid).limit(2).get()),
  ]);

  if (!login.exists || !PLAIN_ROLES.includes(String(login.data()?.role))) return false;
  const mirror = system.data() as { role?: string; collegeId?: string } | undefined;
  if (mirror && (mirror.collegeId !== collegeId || !PLAIN_ROLES.includes(String(mirror.role)))) return false;
  if (!seats.empty || !headed.empty) return false;
  return linked.every((snap, i) => snap.docs.every((d) => PEOPLE[i] === record.collection && d.id === record.id));
}
