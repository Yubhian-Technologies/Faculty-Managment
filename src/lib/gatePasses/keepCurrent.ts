import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { holdsDayLock } from "./rules";
import { refreshPass } from "./service";
import type { GatePass } from "./types";
import { rememberingDirectory } from "./upToDate";
import { depsOf } from "./wiring";

// Called right after something a pass depends on is saved: a student's section, status or Hosteller, a counsellor or
// class in-charge, a holiday, or the class timings. Today's open passes concerned follow it at once (service.ts
// refreshPass). Best effort - it must never fail the change itself; approving re-checks everything anyway, and the
// scheduled sweep (sweep.ts) catches a failure here or a change made any other way.

/** Up to this many students are looked up one by one (one small read each when they have no pass); more read the day's list. */
const BY_STUDENT = 10;

async function refreshAll(db: Firestore, passesOf: (deps: ReturnType<typeof depsOf>, today: string) => Promise<(GatePass | null)[]>): Promise<void> {
  try {
    const base = depsOf(db);
    const deps = { ...base, directory: rememberingDirectory(base.directory) };
    const passes = (await passesOf(deps, istDateKey(deps.clock.now()))).filter((p): p is GatePass => !!p && holdsDayLock(p.status));
    for (const pass of passes) await refreshPass(deps, pass);
  } catch (err) {
    console.error("[gate-passes] could not bring today's passes up to date", err);
  }
}

/** Today's open passes that `concerns` picks out. */
export const syncGatePasses = (db: Firestore, collegeId: string, concerns: (pass: GatePass) => boolean): Promise<void> =>
  refreshAll(db, async (deps, today) => (await deps.store.listByCollege(collegeId, today, today, 1000)).filter(concerns));

/** Today's open passes of these students (student record ids). */
export function syncGatePassesOfStudents(db: Firestore, collegeId: string, studentIds: readonly string[]): Promise<void> {
  const ids = new Set(studentIds);
  if (ids.size === 0) return Promise.resolve();
  if (ids.size > BY_STUDENT) return syncGatePasses(db, collegeId, (p) => ids.has(p.studentId));
  return refreshAll(db, (deps, today) => Promise.all([...ids].map((id) => deps.store.slotHolder(collegeId, id, today))));
}
