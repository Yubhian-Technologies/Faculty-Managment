import type { Firestore } from "firebase-admin/firestore";
import { getISTParts } from "@/lib/attendance/istTime";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import type { PermissionPayload } from "./types";

// Revoking an approved permission ends it FROM NOW ON: every day before today, and every period of today that has already
// started, keeps its On Duty coverage (that attendance has really been taken under the approval); periods of today that
// have not started, and every later day, are given back. Pure rules here; the kind applies them.

export interface PeriodStart { period: number; startTime: string }

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Minutes since IST midnight. */
export const nowMinutesIST = (now: Date = new Date()) => {
  const p = getISTParts(now);
  return p.hour * 60 + p.minute;
};

/**
 * The periods of today the permission covers that have already started (to the minute), sorted.
 * `covered` is the permission's own choice for today; a period the class timing doesn't list counts as not started.
 */
export function startedPeriods(covered: PermissionPayload["periods"], timings: readonly PeriodStart[], nowMinutes: number): number[] {
  return timings
    .filter((t) => minutesOf(t.startTime) <= nowMinutes && (covered === "ALL" || covered.includes(t.period)))
    .map((t) => t.period)
    .sort((a, b) => a - b);
}

/** A class's period start times (its own timing, or the managing department's for a shared first year), or null when unknown. */
export async function periodStartsOf(db: Firestore, collegeId: string, courseId: string | undefined, year: number): Promise<PeriodStart[] | null> {
  if (!courseId) return null;
  const timing = await loadEffectiveTiming(db, collegeId, courseId, year);
  if (!timing) return null;
  const list = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  const out = list.map((p) => ({ period: p.period, startTime: p.startTime }));
  return out.length > 0 ? out : null;
}

/** Does revoking need the keep / remove choice? Yes once the permission already covers a day up to today (attendance may exist for it). */
export const pastAttendanceNeedsChoice = (payload: Pick<PermissionPayload, "coverageDates">, today: string) => payload.coverageDates.some((d) => d <= today);
