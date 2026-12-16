import { expireSharedTags } from "@/lib/cache/sharedCache";
import { forgetPeek, forgetPeekNamespace, sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";
import type { PeriodSubstitution } from "@/types";

// The college's substitutions in force - every period a leave substitute or a manager's adjustment covers - as ONE pool per college,
// shared by every server instance. It is what `getActiveSubstitutionsForDates` (lib/leave/periodCoverage.ts) filters for the student
// timetable, Mark Attendance, the dashboards, Free Faculty and the sweeps. Building it reads every live leave of the college (about 280
// documents) and every active adjustment, and each server instance used to build its own copy every 2 minutes - in the December 2026
// logs `leaveRequests` was the largest collection read by the student routes (62% of `today`'s reads).
//
// What is stored is the minimum the readers use: per entry the covered person's uid and name and the period substitution itself
// (plain strings and numbers) - not the leave request. Freshness is the same 2 minutes the per-instance copy had: the entry carries the
// time it was built (`at`) and is refused once it is that old, so an instance that picks it up late does not keep it longer. A writer
// that accepts a substitution calls `invalidateSubstitutionCache`, which also expires this entry for every instance (tag). The
// attendance WRITE gate asks `fresh` and never reads or writes it. Anything unusable (a miss, an old shape, a malformed entry, a cache
// failure or timeout) means the pool is read from Firestore, as before.

export const SUBSTITUTION_POOL_TTL_MS = 2 * 60_000;
export const substitutionPoolKey = (collegeId: string): string => `substitutionPool|${collegeId}`;
export const substitutionPoolTag = (collegeId: string): string => `substitutionPool:${collegeId}`;
const SHAPE_VERSION = 1;

export type PoolEntry = { req: { uid: string; employeeName: string }; sub: PeriodSubstitution };
interface SharedPool { v: typeof SHAPE_VERSION; start: string; at: number; entries: PoolEntry[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || v === null || typeof v === "string";

/** One entry as the readers use it: who is covered, and the period (date, slot, section, day, period number, substitute). */
export function isPoolEntry(e: unknown): boolean {
  if (!isObj(e) || !isObj(e.req) || !isObj(e.sub)) return false;
  const { req, sub } = e;
  return typeof req.uid === "string" && optStr(req.employeeName)
    && typeof sub.date === "string" && typeof sub.day === "string" && typeof sub.periodNumber === "number" && Number.isFinite(sub.periodNumber)
    && typeof sub.timetableSlotId === "string" && typeof sub.sectionId === "string" && typeof sub.substituteFacultyId === "string"
    && optStr(sub.sectionName) && optStr(sub.subjectId) && optStr(sub.subjectName) && optStr(sub.substituteFacultyName)
    && optStr(sub.startTime) && optStr(sub.endTime) && optStr(sub.courseId);
}

function usable(v: unknown, wantedStart: string, now: number): v is SharedPool {
  const p = v as Partial<SharedPool> | null;
  return !!p && typeof p === "object" && p.v === SHAPE_VERSION && typeof p.start === "string" && p.start <= wantedStart
    && typeof p.at === "number" && p.at <= now + 5_000 && now - p.at < SUBSTITUTION_POOL_TTL_MS
    && Array.isArray(p.entries) && p.entries.every(isPoolEntry);
}

/** The shared pool, if one covers `wantedStart` (the earliest date asked for) and is under 2 minutes old - with the time it was built. Null otherwise. */
export async function readSharedPool(collegeId: string, wantedStart: string): Promise<{ entries: PoolEntry[]; at: number } | null> {
  if (collegeId.includes("|")) return null;
  const hit = await sharedPeek<SharedPool>(substitutionPoolKey(collegeId), { accept: (v) => usable(v, wantedStart, Date.now()) });
  if (!hit || !usable(hit, wantedStart, Date.now())) return null; // the instance's own memory of it may have grown old
  return { entries: hit.entries.map((e) => ({ req: { ...e.req }, sub: { ...e.sub } })), at: hit.at };
}

/** Stores a pool just built from Firestore, in the background (size-guarded, never awaited). */
export function writeSharedPool(collegeId: string, start: string, at: number, entries: PoolEntry[]): void {
  if (collegeId.includes("|")) return;
  const pool: SharedPool = { v: SHAPE_VERSION, start, at, entries };
  storeInBackground(substitutionPoolKey(collegeId), pool, SUBSTITUTION_POOL_TTL_MS, [substitutionPoolTag(collegeId)]);
}

/** A writer changed what is in force: the entry goes for every instance, and this instance forgets what it remembered of it. */
export function expireSharedPool(collegeId?: string): void {
  if (!collegeId) { forgetPeekNamespace("substitutionPool"); return; }
  forgetPeek(substitutionPoolKey(collegeId));
  expireSharedTags([substitutionPoolTag(collegeId)]);
}
