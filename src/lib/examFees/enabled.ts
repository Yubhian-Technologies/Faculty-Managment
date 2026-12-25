// The Super Admin's per-college switch for exam fees (settings/examFee). Off (or unreadable) = the module
// does not exist for that college. Read at most once a minute per server instance.
import type { Firestore } from "firebase-admin/firestore";
import { examFeeSettingsRef } from "./refs";

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; on: boolean }>();

export const forgetExamFeeEnabled = (collegeId: string) => void cache.delete(collegeId);

export async function examFeeEnabled(db: Firestore, collegeId: string): Promise<boolean> {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  const on = (await examFeeSettingsRef(db, collegeId).get()).data()?.enabled === true;
  cache.set(collegeId, { at: Date.now(), on });
  return on;
}
