import { expireSharedTagsNow } from "@/lib/cache/sharedCache";

// The key and tag of a person's fleet-shared Missed Classes for the days before today (lateMarkServer.ts missedPeriods),
// apart from the list's own module so the attendance routes can drop it without loading the list code.

export const lateMarkPastKey = (collegeId: string, uid: string, today: string, days: number): string =>
  `lateMarkPast|${collegeId}|${uid}|${today}|${days}`;
export const lateMarkTag = (collegeId: string, uid: string): string => `lateMark:${collegeId}:${uid}`;

/** After this person opened or submitted a class of an earlier day: their stored Missed Classes are dropped for every
 *  instance before the response goes back. Never throws. */
export async function dropLateMarkCache(collegeId: string, uid: string | null | undefined): Promise<void> {
  if (!uid) return;
  await expireSharedTagsNow([lateMarkTag(collegeId, uid)]);
}
