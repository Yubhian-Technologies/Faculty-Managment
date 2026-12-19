import type { Firestore } from "firebase-admin/firestore";
import { expireSharedTags, sharedCached } from "@/lib/cache/sharedCache";
import { isSingleSourceCollege } from "@/lib/faculty/singleSource";

// Whether the faculty single source of truth is on for a college. It used to be only the FACULTY_SINGLE_SOURCE_COLLEGES
// environment variable (a redeploy to change). The Super Admin can now switch it on or off per college on the college page:
// colleges/{c}/settings/features { facultySingleSource: boolean }. The environment variable still works and still wins: a
// college it names is on whatever the setting says, so nothing already running changes.
//
// A college the environment names costs no read. Any other college is read from the setting at most once a minute for the
// whole fleet (and kept 15 s in each instance); a read that fails counts as off (the old default), so a database problem
// never starts blocking profile edits.

const TTL_MS = 60_000;
const LOCAL_MS = 15_000;

export const featuresSettingRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("features");

const tag = (collegeId: string) => `singleSourceSwitch:${collegeId}`;

/** After the setting was written. */
export function expireSingleSourceSwitch(collegeId: string): void {
  if (collegeId) expireSharedTags([tag(collegeId)]);
}

async function storedSwitch(db: Firestore, collegeId: string): Promise<boolean> {
  try {
    return await sharedCached(
      `singleSourceSwitch|${collegeId}`, TTL_MS,
      async () => (await featuresSettingRef(db, collegeId).get()).data()?.facultySingleSource === true,
      [tag(collegeId)], { localMs: LOCAL_MS },
    );
  } catch {
    return false;
  }
}

/** The one answer every single-source path asks: environment switch, else the Super Admin's setting. */
export async function facultySingleSourceOn(db: Firestore, collegeId: string | undefined | null): Promise<boolean> {
  if (!collegeId) return false;
  if (isSingleSourceCollege(collegeId)) return true;
  return storedSwitch(db, collegeId);
}

/** For the college page: the effective answer and where it comes from. */
export async function singleSourceSwitchState(db: Firestore, collegeId: string): Promise<{ enabled: boolean; setting: boolean; byEnvironment: boolean }> {
  const byEnvironment = isSingleSourceCollege(collegeId);
  const setting = await storedSwitch(db, collegeId);
  return { enabled: byEnvironment || setting, setting, byEnvironment };
}
