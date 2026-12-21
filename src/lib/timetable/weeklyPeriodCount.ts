/** How many periods of the week a faculty member's timetable holds: each day + period once (a split or shared slot is
 *  one period); a period they only cover for someone else (`substitute_` rows) is not their own load. Pure. */
export function weeklyPeriodCount(slots: readonly { id: string; day: string; periodNumber: number }[]): number {
  return new Set(slots.filter((s) => !s.id.startsWith("substitute_")).map((s) => `${s.day}_${s.periodNumber}`)).size;
}
