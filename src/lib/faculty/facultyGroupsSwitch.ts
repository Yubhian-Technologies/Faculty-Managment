import type { Firestore } from "firebase-admin/firestore";

// Faculty groups switch, per college (Super Admin > Colleges > <college> > Features). OFF by default: the College and
// Admin groups keep checking in, applying for leave and taking classes until it is switched on. The College Office's
// monthly upload works either way. Office-Only Faculty are not affected by it (their limits always apply).

export const facultyGroupsSettingRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("facultyGroups");

const TTL_MS = 60_000;
// Keyed by the database instance, so separate test databases never share an answer.
const cache = new WeakMap<Firestore, Map<string, { at: number; on: boolean }>>();

export async function facultyGroupsOn(db: Firestore, collegeId: string): Promise<boolean> {
  let byCollege = cache.get(db);
  if (!byCollege) cache.set(db, (byCollege = new Map()));
  const hit = byCollege.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  const on = (await facultyGroupsSettingRef(db, collegeId).get()).data()?.enabled === true;
  byCollege.set(collegeId, { at: Date.now(), on });
  return on;
}

export function expireFacultyGroupsSwitch(db: Firestore, collegeId: string): void {
  cache.get(db)?.delete(collegeId);
}
