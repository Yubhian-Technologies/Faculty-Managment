import type { Firestore } from "firebase-admin/firestore";
import { getWorkingDayWeightsForRole } from "@/lib/attendance/workingDays";
import type { UserRole } from "@/types/core";
import { countWorkingDays } from "./dayCounter";
import { getHolidayDateKeys } from "./holidaysCount";

const WINDOW_MS = 30 * 86_400_000;

/** Whether a date near [from, to] is no working day for this person (Sunday / holiday) - the rule leave days count by. */
export async function loadDayOff(
  db: Firestore, collegeId: string, from: Date, to: Date, department: string | undefined, role: UserRole,
): Promise<(iso: string) => boolean> {
  const start = new Date(from.getTime() - WINDOW_MS), end = new Date(to.getTime() + WINDOW_MS);
  const [holidays, weights] = await Promise.all([
    getHolidayDateKeys(db, collegeId, start, end, department),
    getWorkingDayWeightsForRole(db, collegeId, start, end, role),
  ]);
  return (iso) => countWorkingDays(new Date(iso), new Date(iso), holidays, false, weights) === 0;
}
