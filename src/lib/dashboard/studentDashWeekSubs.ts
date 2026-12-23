import { sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";

// The leave substitutes the student dashboard shows for a section's week ("Sub Teacher" on a period), shared by every
// server instance.
//
// Why: working them out (getActiveSubstitutionsForDates with the section) reads the section's WHOLE timetable again
// whenever a teacher of that section has a substitute that week - about 47 reads in the test world, repeated by every
// server instance every 3 minutes (the per-instance cache's life). On 19/12/2026 timetable slots were still about half
// of the dashboard's reads after the section timetable itself was shared.
//
// Only what the dashboard shows is kept: the date, the period (timetable slot id) and the substitute's name - never who
// is on leave. Freshness is unchanged: an answer is never older than 3 minutes counted from its Firestore read, as the
// per-instance copy was (the entry carries the time it was read and is refused after that). A miss, an expired or
// malformed entry, a cache error, timeout or open breaker reads Firestore as before. Off Vercel the lookup always misses,
// so the behaviour there is the old per-instance cache.

export const DASH_WEEK_SUBS_TTL_MS = 3 * 60_000;
const SHAPE_VERSION = 1;
const LOCAL_MAX = 1_000;

export interface DashWeekSub {
  date: string;
  timetableSlotId: string;
  substituteFacultyName: string;
}

export interface StoredWeekSubs {
  v: typeof SHAPE_VERSION;
  /** When it was read from Firestore (ms). */
  at: number;
  subs: DashWeekSub[];
}

export const dashWeekSubsKey = (collegeId: string, sectionId: string, monday: string): string =>
  `studentDashSubs|${collegeId}|${sectionId}|${monday}`;
export const dashWeekSubsTag = (collegeId: string): string => `studentDashSubs:${collegeId}`;

const isStr = (v: unknown): v is string => typeof v === "string";

/** The current shape, every element well formed, not older than 3 minutes. */
export function usableWeekSubs(v: unknown, now: number): v is StoredWeekSubs {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Partial<StoredWeekSubs>;
  if (o.v !== SHAPE_VERSION || typeof o.at !== "number" || !Number.isFinite(o.at)) return false;
  if (o.at > now + 60_000 || now - o.at >= DASH_WEEK_SUBS_TTL_MS) return false;
  return Array.isArray(o.subs) && o.subs.every((s) => !!s && typeof s === "object"
    && isStr((s as DashWeekSub).date) && isStr((s as DashWeekSub).timetableSlotId) && isStr((s as DashWeekSub).substituteFacultyName));
}

/** Only the fields the dashboard shows. */
export function slimSubs(subs: { date: string; timetableSlotId: string; substituteFacultyName?: string }[]): DashWeekSub[] {
  return subs.map((s) => ({ date: s.date, timetableSlotId: s.timetableSlotId, substituteFacultyName: s.substituteFacultyName ?? "" }));
}

const local = new Map<string, { until: number; value: StoredWeekSubs }>();
const loads = new Map<string, Promise<StoredWeekSubs>>();

function keepLocally(key: string, value: StoredWeekSubs) {
  const now = Date.now();
  if (local.size >= LOCAL_MAX) {
    for (const [k, e] of local) if (e.until <= now) local.delete(k);
    if (local.size >= LOCAL_MAX) local.clear();
  }
  local.set(key, { until: value.at + DASH_WEEK_SUBS_TTL_MS, value });
}

const copy = (s: StoredWeekSubs): DashWeekSub[] => s.subs.map((x) => ({ ...x }));

/**
 * The section's substitutes for the week starting `monday`: this instance's copy, else the fleet's, else `read()` from
 * Firestore (stored for the fleet). Concurrent callers of one instance share one lookup / read.
 */
export async function loadDashWeekSubs(
  collegeId: string, sectionId: string, monday: string,
  read: () => Promise<DashWeekSub[]>,
): Promise<DashWeekSub[]> {
  const key = dashWeekSubsKey(collegeId, sectionId, monday);
  const hit = local.get(key);
  if (hit && hit.until > Date.now()) return copy(hit.value);

  let load = loads.get(key);
  if (!load) {
    const shareable = ![collegeId, sectionId, monday].some((p) => p.includes("|"));
    const started: Promise<StoredWeekSubs> = (async () => {
      if (shareable) {
        const fleet = await sharedPeek<StoredWeekSubs>(key, { accept: (v) => usableWeekSubs(v, Date.now()) });
        if (fleet) { keepLocally(key, fleet); return fleet; }
      }
      const at = Date.now();
      const stored: StoredWeekSubs = { v: SHAPE_VERSION, at, subs: await read() };
      keepLocally(key, stored);
      if (shareable) storeInBackground(key, stored, DASH_WEEK_SUBS_TTL_MS, [dashWeekSubsTag(collegeId)]);
      return stored;
    })();
    load = started;
    loads.set(key, started);
    const forget = () => { if (loads.get(key) === started) loads.delete(key); };
    started.then(forget, forget);
  }
  return copy(await load);
}
