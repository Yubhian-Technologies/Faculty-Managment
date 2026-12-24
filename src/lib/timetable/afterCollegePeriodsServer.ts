import type { Firestore } from "firebase-admin/firestore";
import { readStoredAfterCollegePeriods, type AfterCollegePeriod } from "./afterCollegePeriods";

// The college's after-college periods (set by the College Office, one list per year of study):
// colleges/{c}/settings/afterCollegePeriods { byYear: { "1": [{ period, startTime, endTime }], "2": [...] } }, 60 s cached.
// Unreadable or missing = none, so a read failure never blocks a regular class - only Honors / Minor periods in these
// slots wait for it.

export type AfterCollegeByYear = Record<number, AfterCollegePeriod[]>;

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<AfterCollegeByYear> }>();

export const afterCollegeRef = (db: Firestore, c: string) =>
  db.collection("colleges").doc(c).collection("settings").doc("afterCollegePeriods");

export function invalidateAfterCollegePeriods(c?: string): void {
  if (!c) cache.clear(); else cache.delete(c);
}

/** Every year's list at once (one read, cached) - for code that works across several years. */
export function loadAfterCollegeByYear(db: Firestore, c: string): Promise<AfterCollegeByYear> {
  const hit = cache.get(c);
  if (hit && Date.now() - hit.at < TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  let value: Promise<AfterCollegeByYear>;
  try {
    value = afterCollegeRef(db, c).get()
      .then((s) => {
        const raw = (s.data() as { byYear?: Record<string, unknown> } | undefined)?.byYear ?? {};
        const out: AfterCollegeByYear = {};
        for (const [y, list] of Object.entries(raw)) {
          const year = Number(y);
          const periods = readStoredAfterCollegePeriods(list);
          if (Number.isInteger(year) && periods.length > 0) out[year] = periods;
        }
        return out;
      })
      .catch(() => ({}));
  } catch {
    value = Promise.resolve({});
  }
  cache.set(c, { at: Date.now(), value });
  return value;
}

/** One year's after-college periods. */
export async function loadAfterCollegePeriods(db: Firestore, c: string, year: number): Promise<AfterCollegePeriod[]> {
  return (await loadAfterCollegeByYear(db, c))[Number(year)] ?? [];
}

/** The smallest College End Time ("HH:MM") of any course in this year of study, or null when none is set. */
export async function earliestCollegeEndTime(db: Firestore, c: string, year: number): Promise<string | null> {
  const snap = await db.collection("colleges").doc(c).collection("courseYearTimings").get();
  let earliest: string | null = null;
  for (const d of snap.docs) {
    if (Number(d.get("year")) !== Number(year)) continue;
    const end = d.get("collegeEndTime");
    if (typeof end === "string" && /^\d{2}:\d{2}$/.test(end) && (!earliest || end < earliest)) earliest = end;
  }
  return earliest;
}

/** Period numbers (101 and up) that this year's Honors / Minor classes of any term hold today. */
export async function usedAfterCollegeNumbers(db: Firestore, c: string, year: number): Promise<number[]> {
  const snap = await db.collection("colleges").doc(c).collection("programmeClasses").get();
  const used = new Set<number>();
  for (const d of snap.docs) {
    if (Number(d.get("year")) !== Number(year)) continue;
    for (const p of (d.get("periods") ?? []) as { periodNumber?: number }[]) {
      if (Number(p?.periodNumber) >= 101) used.add(Number(p.periodNumber));
    }
  }
  return [...used].sort((a, b) => a - b);
}
