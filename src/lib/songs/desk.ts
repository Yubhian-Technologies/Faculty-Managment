import type { Firestore } from "firebase-admin/firestore";
import { membershipRef, unitsCol, type Actor } from "@/lib/functionalUnits/server";
import type { FunctionalUnit, UnitMembership } from "@/types/functionalUnit";

// Who keeps the song list: the head and members of the campus unit marked `songDesk` (and of its sub-units). Read from the
// unit and the person's membership, never from the session - there is no login role for it.

const cache = new Map<string, { at: number; desk: FunctionalUnit | null }>();
export const clearSongDeskCache = () => cache.clear();

/** The campus's song desk unit, or null. Kept 60 s: every staff login asks this for its menu. */
async function songDeskOf(db: Firestore, locationId: string): Promise<FunctionalUnit | null> {
  const hit = cache.get(locationId);
  if (hit && Date.now() - hit.at < 60_000) return hit.desk;
  const snap = await unitsCol(db, locationId).where("songDesk", "==", true).get();
  const desk = snap.docs.map((d) => ({ ...(d.data() as FunctionalUnit), id: d.id })).find((u) => u.active) ?? null;
  cache.set(locationId, { at: Date.now(), desk });
  return desk;
}

export async function keepsSongList(db: Firestore, actor: Actor): Promise<boolean> {
  if (actor.kind !== "STAFF") return false;
  const desk = await songDeskOf(db, actor.locationId);
  if (!desk) return false;
  if (desk.head?.uid === actor.uid && desk.head.collegeId === actor.collegeId) return true;
  const mine = (await membershipRef(db, actor.collegeId, actor.uid).get()).data() as UnitMembership | undefined;
  return !!mine?.active && (mine.active.unitId === desk.id || mine.active.parentId === desk.id);
}
