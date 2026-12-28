import type { Firestore } from "firebase-admin/firestore";
import { BLOCKERS_OFF, cleanSettings, type CheckOutBlockerSettings } from "./rules";

// The Super Admin's per-college setting (colleges/{c}/settings/checkOutBlockers). Missing or unreadable = off.
// Read at most once a minute per server instance, like the other college switches.

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: CheckOutBlockerSettings }>();

export const checkOutBlockersRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("checkOutBlockers");

export const forgetCheckOutBlockerSettings = (collegeId: string) => void cache.delete(collegeId);

export async function getCheckOutBlockerSettings(db: Firestore, collegeId: string): Promise<CheckOutBlockerSettings> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value = BLOCKERS_OFF;
  try {
    value = cleanSettings((await checkOutBlockersRef(db, collegeId).get()).data());
  } catch (err) {
    console.error("[checkOutBlockers] settings", err); // never stop a check-out because the setting could not be read
  }
  cache.set(collegeId, { at: Date.now(), value });
  return value;
}
