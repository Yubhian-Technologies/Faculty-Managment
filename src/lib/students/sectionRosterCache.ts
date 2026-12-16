import { expireSharedTags } from "@/lib/cache/sharedCache";
import { forgetPeekNamespace, rememberPeek, sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";
import type { StudentRecord } from "@/types";
import { fetchSectionStudents, type SectionIdentity } from "@/lib/students/sectionRoster";

// A TTL cache in front of fetchSectionStudents, scoped to the one call site
// that re-reads the exact same roster over and over in a single day:
// opening attendance for a period (student-attendance/route.ts POST). A
// 60-student section has ~7 periods/day, each paying ~60 reads for a roster
// that hasn't changed since the first one - this cuts that to one real read
// per section per TTL window.
//
// TTL must span the WHOLE teaching day from the first fetch, not just the
// gap between two periods: this entry's `at` is only set on a miss (not
// refreshed on a hit - see below), so a TTL shorter than "first period to
// last period" would expire partway through the day and start missing
// again for the later periods, even though the roster never changed. 10
// hours covers a ~7.5h teaching day (09:00-16:30) with margin for a longer
// one, while staying well under the ~16h overnight gap to the next day's
// first period - so no explicit date-awareness is needed to avoid leaking
// into tomorrow.
const TTL_MS = 10 * 60 * 60_000;

// Same tradeoff as lib/auth/liveRoles.ts's role cache, documented there and
// accepted here too: this is an in-process Map, so it only helps when a
// request lands on a warm serverless instance that already holds the entry
// - not a platform-wide guarantee on Vercel. It also means a student
// added/dropped mid-day can take up to TTL_MS (10h, i.e. effectively "for
// the rest of today") to show up on THIS path specifically; every other
// fetchSectionStudents caller (reports, office correction, promote) is
// untouched and always reads live.

// Fleet copy (Vercel Runtime Cache, `sharedPeek` / `storeInBackground`): a server instance that has no copy of a roster asks the
// fleet before reading Firestore. Only what the three callers read is kept - id, Regd. No, name, status (DETAINED tag), Date of
// Joining - never the rest of a student's record. Expired by the `students:{college}` tag every student-moving route already
// expires through `invalidateSectionRosterCache`; the TTL bounds anything that route list misses. A miss, error, timeout, open
// breaker or malformed entry reads Firestore as before.
export const SECTION_ROSTER_SHARED_TTL_MS = 10 * 60_000;
export const sectionRosterKey = (collegeId: string, identity: SectionIdentity): string => `sectionRoster|${keyFor(collegeId, identity)}`;
export const sectionRosterTag = (collegeId: string): string => `students:${collegeId}`;
const SHARED_VERSION = 1;

type RosterStudent = StudentRecord & { id: string };
interface SharedRoster { v: number; key: string; students: RosterStudent[] }

const optString = (v: unknown): boolean => v === undefined || typeof v === "string";
const usableShared = (key: string) => (value: unknown): boolean => {
  const o = value as Partial<SharedRoster> | null;
  if (!o || typeof o !== "object" || o.v !== SHARED_VERSION || o.key !== key || !Array.isArray(o.students)) return false;
  return o.students.every((s) => !!s && typeof s === "object" && typeof s.id === "string" && s.id !== ""
    && optString(s.rollNumber) && optString(s.name) && optString(s.status) && optString((s as { dateOfJoining?: unknown }).dateOfJoining));
};

function compact(students: RosterStudent[]): RosterStudent[] {
  return students.map((s) => {
    const o: Record<string, unknown> = { id: s.id };
    if (s.rollNumber !== undefined) o.rollNumber = s.rollNumber;
    if (s.name !== undefined) o.name = s.name;
    if (s.status !== undefined) o.status = s.status;
    const doj = (s as { dateOfJoining?: unknown }).dateOfJoining;
    if (typeof doj === "string") o.dateOfJoining = doj;
    return o as unknown as RosterStudent;
  });
}

interface CacheEntry { at: number; students: (StudentRecord & { id: string })[] }
const cache = new Map<string, CacheEntry>();

function keyFor(collegeId: string, identity: SectionIdentity): string {
  return `${collegeId}/${identity.department}/${identity.sectionName}/${identity.year ?? ""}/${identity.courseId ?? ""}/${identity.labBatch ?? ""}/${identity.counsellorUid ?? ""}`;
}

/** Forget a college's saved rosters - a student moved out of / into a section (detained, placed, discontinued) must not stay on today's marking lists. */
export function invalidateSectionRosterCache(collegeId?: string): void {
  forgetPeekNamespace("sectionRoster"); // this instance's 10-second memo of the fleet copy
  if (!collegeId) { cache.clear(); return; }
  for (const k of Array.from(cache.keys())) if (k.startsWith(`${collegeId}/`)) cache.delete(k);
  // Every route that adds, moves or removes students (or changes their counsellor) calls this, so the answers shared by
  // all server instances (lib/cache/sharedCache.ts) are expired in the same place.
  expireSharedTags([sectionRosterTag(collegeId)]);
}

export async function fetchSectionStudentsCached(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
): Promise<(StudentRecord & { id: string })[]> {
  const key = keyFor(collegeRef.id, identity);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.students;

  // "|" joins the parts of the shared key: a part that has one could read as another section - read live, as before.
  const shareable = !key.includes("|");
  const sharedKey = sectionRosterKey(collegeRef.id, identity);
  if (shareable) {
    const shared = await sharedPeek<SharedRoster>(sharedKey, { accept: usableShared(key) });
    if (shared) {
      cache.set(key, { at: Date.now(), students: shared.students });
      return shared.students;
    }
  }
  const students = await fetchSectionStudents(collegeRef, identity);
  cache.set(key, { at: Date.now(), students });
  if (shareable) {
    const value: SharedRoster = { v: SHARED_VERSION, key, students: compact(students) };
    rememberPeek(sharedKey, value);
    storeInBackground(sharedKey, value, SECTION_ROSTER_SHARED_TTL_MS, [sectionRosterTag(collegeRef.id)]);
  }
  return students;
}
