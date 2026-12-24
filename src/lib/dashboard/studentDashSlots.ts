import { sharedPeek, storeInBackground } from "@/lib/cache/sharedPeek";
import type { MidWindows } from "@/lib/timetable/slotScope";
import type { DayOfWeek } from "@/types";

// The student dashboard's section timetable (every live slot of the section with its times, short codes and lab batch,
// the period numbers and the Mid windows of mid-scoped slots), shared by every server instance.
//
// Before: each server instance read it once per section and kept it 15 minutes. A new instance (every deploy, every
// scale-up at 08:00-09:00 when students arrive) read every section again - about half of the dashboard's Firestore reads
// in the 19/12/2026 logs were these timetable slots.
//
// Now: an instance first looks in the fleet-wide cache (`sharedPeek`: 250 ms timeout, a circuit breaker per namespace, no
// Firestore read); only a miss reads Firestore, and that result is stored for the other instances (`storeInBackground`).
//
// Freshness is unchanged: an answer is never older than 15 minutes counted from its Firestore read, exactly as the
// per-instance copy was. A fleet entry carries the time it was read (`at`); this instance keeps it only for what is left
// of those 15 minutes and the entry is refused once they have passed. No writer expires it (none did before either).
//
// Anything unusable - a miss, an expired, malformed or older-shape entry, a cache error, timeout or open breaker, an id
// containing "|" - means "read it yourself", exactly as before. Off Vercel and under tests without the fleet mock the
// lookup always misses, so the behaviour there is the old per-instance cache.

export const DASH_SLOTS_TTL_MS = 15 * 60_000;
const SHAPE_VERSION = 2;
const LOCAL_MAX = 600;

export interface DashSlotMeta {
  id: string;
  day: DayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  code: string;
  subjectId: string;
  subjectName: string;
  facultyId: string;
  facultyName: string;
  room: string;
  labBatch: string;
  midScope?: number | null;
  semester?: number | null;
  /** Set on an Honors / Minor period only, so the student view can show it to the students who opted in. */
  programme?: string;
  electiveGroupId?: string;
  electiveBatch?: string;
}

export interface DashSlotData {
  periods: number[];
  slots: DashSlotMeta[];
  midWindows: Map<string, MidWindows>;
  shortCodeMap: Record<string, string>;
}

/** The plain-JSON form kept in the fleet cache. */
export interface StoredDashSlots {
  v: typeof SHAPE_VERSION;
  /** When it was read from Firestore (ms). */
  at: number;
  periods: number[];
  slots: DashSlotMeta[];
  midWindows: [string, MidWindows][];
  shortCodeMap: Record<string, string>;
}

export const dashSlotsKey = (collegeId: string, sectionId: string, academicYear: string, semester: number | null): string =>
  `studentDashSlots|${collegeId}|${sectionId}|${academicYear}|${semester ?? "all"}`;
export const dashSlotsTag = (collegeId: string): string => `studentDashSlots:${collegeId}`;

export function toStored(data: DashSlotData, at: number): StoredDashSlots {
  return { v: SHAPE_VERSION, at, periods: data.periods, slots: data.slots, midWindows: [...data.midWindows.entries()], shortCodeMap: data.shortCodeMap };
}

/** A copy of its own for the request: nothing a caller does to it reaches the cached entry. */
export function fromStored(s: StoredDashSlots): DashSlotData {
  return {
    periods: [...s.periods],
    slots: s.slots.map((x) => ({ ...x })),
    midWindows: new Map(s.midWindows.map(([k, w]) => [k, Object.fromEntries(Object.entries(w).map(([n, x]) => [n, { ...x }])) as MidWindows])),
    shortCodeMap: { ...s.shortCodeMap },
  };
}

const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optNum = (v: unknown) => v === undefined || v === null || isNum(v);

function isSlot(v: unknown): v is DashSlotMeta {
  if (!isObj(v)) return false;
  return isStr(v.id) && isStr(v.day) && isNum(v.periodNumber)
    && isStr(v.startTime) && isStr(v.endTime) && isStr(v.code) && isStr(v.subjectId) && isStr(v.subjectName)
    && isStr(v.facultyId) && isStr(v.facultyName) && isStr(v.room) && isStr(v.labBatch)
    && optNum(v.midScope) && optNum(v.semester);
}

function isMidWindows(v: unknown): v is MidWindows {
  if (!isObj(v)) return false;
  return Object.entries(v).every(([k, w]) => /^\d+$/.test(k) && isObj(w) && (w.from === null || isStr(w.from)) && isStr(w.to));
}

/** Every element the dashboard reads is well formed, the shape is the current one and it has not outlived 15 minutes. */
export function usableStored(v: unknown, now: number): v is StoredDashSlots {
  if (!isObj(v) || v.v !== SHAPE_VERSION || !isNum(v.at)) return false;
  if (v.at > now + 60_000 || now - v.at >= DASH_SLOTS_TTL_MS) return false;
  if (!Array.isArray(v.periods) || !v.periods.every(isNum)) return false;
  if (!Array.isArray(v.slots) || !v.slots.every(isSlot)) return false;
  if (!Array.isArray(v.midWindows) || !v.midWindows.every((e) => Array.isArray(e) && e.length === 2 && isStr(e[0]) && isMidWindows(e[1]))) return false;
  if (!isObj(v.shortCodeMap) || !Object.values(v.shortCodeMap).every(isStr)) return false;
  return true;
}

const local = new Map<string, { until: number; value: StoredDashSlots }>();
const loads = new Map<string, Promise<StoredDashSlots>>();

function keepLocally(key: string, value: StoredDashSlots) {
  const now = Date.now();
  if (local.size >= LOCAL_MAX) {
    for (const [k, e] of local) if (e.until <= now) local.delete(k);
    if (local.size >= LOCAL_MAX) local.clear();
  }
  local.set(key, { until: value.at + DASH_SLOTS_TTL_MS, value });
}

/** Test hook: a new "server instance". */
export function forgetDashSlotsLocal(): void { local.clear(); loads.clear(); }

/**
 * The section's timetable data for the dashboard: this instance's copy, else the fleet's, else `read()` from Firestore
 * (stored for the fleet). Concurrent callers of one instance share one lookup / read.
 */
export async function loadDashSlotData(
  collegeId: string, sectionId: string, academicYear: string, semester: number | null,
  read: () => Promise<DashSlotData>,
): Promise<DashSlotData> {
  const key = dashSlotsKey(collegeId, sectionId, academicYear, semester);
  const now = Date.now();
  const hit = local.get(key);
  if (hit && hit.until > now) return fromStored(hit.value);

  let load = loads.get(key);
  if (!load) {
    const shareable = ![collegeId, sectionId, academicYear].some((p) => p.includes("|"));
    const started: Promise<StoredDashSlots> = (async () => {
      if (shareable) {
        const fleet = await sharedPeek<StoredDashSlots>(key, { accept: (v) => usableStored(v, Date.now()) });
        if (fleet) { keepLocally(key, fleet); return fleet; }
      }
      const at = Date.now();
      const stored = toStored(await read(), at);
      keepLocally(key, stored);
      if (shareable) storeInBackground(key, stored, DASH_SLOTS_TTL_MS, [dashSlotsTag(collegeId)]);
      return stored;
    })();
    load = started;
    loads.set(key, started);
    const forget = () => { if (loads.get(key) === started) loads.delete(key); };
    started.then(forget, forget);
  }
  return fromStored(await load);
}
