import type { Firestore } from "firebase-admin/firestore";
import { expireSharedTags, sharedCached } from "@/lib/cache/sharedCache";
import { counsellingPeriodsOn } from "@/lib/counselling/rules";

// Whether Counselling periods are switched on for a college. It used to be only the COUNSELLING_PERIOD_COLLEGES environment
// variable (a redeploy to change). Now the College Admin can switch it on or off for their own college:
// colleges/{c}/settings/counselling { periodsEnabled: boolean }. The environment variable still works and still wins: a
// college it names (or "ALL") is on whatever the setting says, so nothing already running changes.
//
// Read from the setting at most once a minute for the whole fleet; a read that fails counts as off (the old default), so a
// database problem never starts changing timetables.

const TTL_MS = 60_000;

export const counsellingSettingRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("counselling");

const tag = (collegeId: string) => `counsellingSwitch:${collegeId}`;

/** After the setting was written. */
export function expireCounsellingSwitch(collegeId: string): void {
  if (collegeId) expireSharedTags([tag(collegeId)]);
}

async function storedSwitch(db: Firestore, collegeId: string): Promise<boolean> {
  try {
    return await sharedCached(
      `counsellingSwitch|${collegeId}`, TTL_MS,
      async () => (await counsellingSettingRef(db, collegeId).get()).data()?.periodsEnabled === true,
      [tag(collegeId)], { localMs: 0 },
    );
  } catch {
    return false;
  }
}

/** The one answer every counselling path asks: environment switch, else the College Admin's setting. */
export async function counsellingPeriodsEnabled(db: Firestore, collegeId: string): Promise<boolean> {
  if (counsellingPeriodsOn(collegeId)) return true;
  return storedSwitch(db, collegeId);
}

/** For the settings card: the effective answer and where it comes from. */
export async function counsellingSwitchState(db: Firestore, collegeId: string): Promise<{ enabled: boolean; setting: boolean; byEnvironment: boolean }> {
  const byEnvironment = counsellingPeriodsOn(collegeId);
  const setting = await storedSwitch(db, collegeId);
  return { enabled: byEnvironment || setting, setting, byEnvironment };
}
