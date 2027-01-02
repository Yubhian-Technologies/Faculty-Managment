// The check-in screens' read of /api/college/attendance/campus-location.

import type { CampusLocation } from "@/lib/attendance/geofence";

export interface CheckInPlace { campusLocation: CampusLocation | null; lateAfter?: string; unitName?: string }

/** How long a screen waits for today's cut-off before going on with the default. */
export const CUTOFF_WAIT_MS = 8000;

/** null = could not be read. */
export async function fetchCheckInPlace(): Promise<CheckInPlace | null> {
  try {
    const res = await fetch("/api/college/attendance/campus-location");
    return res.ok ? ((await res.json()) as CheckInPlace) : null;
  } catch {
    return null;
  }
}

/** `read`, or null once `ms` has passed - so a slow network never holds the screen. */
export function within<T>(read: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([read, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}
