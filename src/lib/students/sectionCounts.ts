import { expireSharedTagsNow, sharedCached } from "@/lib/cache/sharedCache";
import type { Firestore } from "firebase-admin/firestore";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { getAdminDb } from "@/lib/firebase/admin";
import { markStrengthRowsStale } from "@/lib/students/strength/rowsStore";
import { loadStoredCounts, markSectionCountsStale, storeCounts, type CountGroup } from "@/lib/students/sectionCountStore";

// Enrolled students per (department, section, year, cross-listed department, course) for the
// Sections list. Counting means reading every student document of the departments listed, and
// 23 screens call that list, so the finished count map is shared for a short time instead of
// being rebuilt on each call. Routes that add, move, promote or delete students call
// invalidateSectionCountCache so their own next list is fresh; elsewhere a count can lag by
// at most the TTL.

// 10 minutes (was 60 s): the Sections list behind 23 screens re-read every student of the listed departments on each
// miss (~800 a call, ~330K reads a day). Every route that adds, moves, promotes or deletes students clears it.
//
// One scan per COLLEGE, not per department list. Callers ask with different lists (an HOD, the Principal, a year or a course
// filter), and each list used to be read and kept on its own - in December 2026 a miss cost about 4,800 reads and the
// Sections list missed about every 20 minutes. The students are now read once, reduced to the distinct
// (department, section, year, cross-listed department, course) combinations with a count, kept for the whole fleet,
// and each request filters that small list by its own departments - with exactly the rule the two per-list queries had.
// Under this sits a stored copy (sectionCountStore.ts, one document per college): a miss here costs one read while no
// student has changed, and a full scan only after a change (the same writers that call invalidateSectionCountCache).
const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 40;

/** One distinct combination of the students' fields, as stored: [department, section, year, secondaryDepartment, courseId, students]. */
type Group = CountGroup;

const cache = new Map<string, { at: number; value: Promise<Group[]> }>();

// Call it AFTER the student write (in a `finally`, so a part-written request counts too) and await it: cleared before the
// write, or left un-awaited, a reader in between could rebuild the old counts and keep them as current for hours.
export async function invalidateSectionCountCache(collegeId?: string): Promise<void> {
  // Every route that adds, moves, promotes or removes students calls this, so the saved attendance-marking lists
  // (sectionRosterCache) are cleared at the same moment and a moved student never lingers on today's list.
  invalidateSectionRosterCache(collegeId);
  if (!collegeId) { cache.clear(); return; }
  for (const key of cache.keys()) if (key.startsWith(`${collegeId}|`)) cache.delete(key);
  // The stored copy (sectionCountStore.ts) is marked out of date too, so the next rebuild scans the students once.
  if (!process.env.VITEST) {
    try {
      const db = getAdminDb();
      await Promise.all([
        markSectionCountsStale(db, collegeId).catch((e) => console.error("[sectionCounts] mark stale", e)),
        markStrengthRowsStale(db, collegeId).catch((e) => console.error("[student-strength] mark stale", e)),
      ]);
    } catch { /* no database in this environment */ }
  }
  // Awaited here (invalidateSectionRosterCache above does not wait): the page re-reads its list right after its save.
  await expireSharedTagsNow([`students:${collegeId}`]);
}

export async function getSectionStudentCounts(db: Firestore, collegeId: string, deptNames: string[]): Promise<Map<string, number>> {
  return countsFor(await collegeGroups(db, collegeId), new Set(deptNames));
}

function collegeGroups(db: Firestore, collegeId: string): Promise<Group[]> {
  const key = `${collegeId}|all`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.value;

  // Read once for the whole fleet (not once per server instance); every route that changes students expires it.
  const value = sharedCached<Group[]>(`sectionCountGroups|${collegeId}`, TTL_MS, () => readGroups(db, collegeId), [`students:${collegeId}`], { localMs: 0 });
  if (cache.size >= MAX_ENTRIES) {
    for (const [k, v] of cache) if (now - v.at >= TTL_MS) cache.delete(k);
    if (cache.size >= MAX_ENTRIES) cache.clear();
  }
  cache.set(key, { at: now, value });
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
  return value;
}

/** The stored counts when current (one read); otherwise a scan of every student, saved for the next caller. */
export async function readGroups(db: Firestore, collegeId: string): Promise<Group[]> {
  let version: number | null = null;
  try {
    const stored = await loadStoredCounts(db, collegeId);
    if (stored.groups) return stored.groups;
    version = stored.version;
  } catch { /* the stored copy is an optimisation: scan the students instead */ }
  const groups = await scanGroups(db, collegeId);
  if (version !== null) await storeCounts(db, collegeId, version, groups).catch((e) => console.error("[sectionCounts] store", e));
  return groups;
}

async function scanGroups(db: Firestore, collegeId: string): Promise<Group[]> {
  const snap = await db.collection("colleges").doc(collegeId).collection("students").get();
  const groups = new Map<string, Group>();
  for (const d of snap.docs) {
    const s = d.data() as { department?: string; section?: string; year?: number; secondaryDepartment?: string; courseId?: string };
    const g: Omit<Group, 5> = [s.department ?? "", s.section ?? "", s.year ?? 0, s.secondaryDepartment ?? "", s.courseId ?? ""] as unknown as Omit<Group, 5>;
    const k = JSON.stringify(g);
    const cur = groups.get(k);
    if (cur) cur[5] += 1;
    else groups.set(k, [...g, 1] as Group);
  }
  return [...groups.values()];
}

/**
 * The per-list rule, unchanged: a student whose DEPARTMENT is in the list is counted under their own department; otherwise,
 * one whose cross-listed (secondary) department is in the list is counted under THAT department, never itself cross-listed.
 */
function countsFor(groups: Group[], names: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [department, section, year, secondary, courseId, n] of groups) {
    let key: string;
    if (department !== "" && names.has(department)) key = `${department}|${section}|${year}|${secondary.toLowerCase()}|${courseId}`;
    else if (secondary !== "" && names.has(secondary)) key = `${secondary}|${section}|${year}||${courseId}`;
    else continue;
    out.set(key, (out.get(key) ?? 0) + n);
  }
  return out;
}
