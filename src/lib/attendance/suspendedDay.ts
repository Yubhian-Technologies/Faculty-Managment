// Class-work-suspended days (Holidays menu > Class Work Suspended). One document per date:
//   colleges/{c}/classworkSuspendedDays/{YYYY-MM-DD} = { date, reason, people: { [loginUid]: "MUST" | "MAY" } }
// The date has no classes for anyone. The people listed follow their own attendance rule that day; everyone else is
// unchanged:
//   MUST - has to check in and out, at any time (never Late, no early check-out rule), even on a holiday or Sunday.
//   MAY  - may check in and out at any time; not coming, or not checking out, is never followed up.

export type SuspendedMode = "MUST" | "MAY";

export interface SuspendedDay {
  date: string;
  reason: string;
  people: Record<string, SuspendedMode>;
  version: number;
  updatedByName?: string;
}

/** One person's rule on one date. */
export interface PersonDay { mode: SuspendedMode; reason: string }

export const SUSPENDED_COLLECTION = "classworkSuspendedDays";
export const SUSPENDED_PREFIX = "Class work suspended";
/** Stored as the record's `lateAfter`, so every screen that judges Late from the record shows the day on time. */
export const SUSPENDED_LATE_AFTER = "23:59";

export const SUSPENDED_MODE_LABELS: Record<SuspendedMode, string> = { MUST: "Must Come", MAY: "May Come" };

export const suspendedReasonText = (reason: string) => (reason ? `${SUSPENDED_PREFIX}: ${reason}` : SUSPENDED_PREFIX);

/** date -> this person's rule, for the days they are listed on. */
export function personDays(days: readonly SuspendedDay[], uid: string): Map<string, PersonDay> {
  return new Map(days.filter((d) => d.people?.[uid]).map((d) => [d.date, { mode: d.people[uid], reason: d.reason }]));
}
