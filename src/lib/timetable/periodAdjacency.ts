/**
 * Whether two back-to-back period numbers are ONE continuous stretch of class: the first period's end time is the
 * next period's start time. A Lunch or Short Break between them (11:50-12:40, break, 13:30-14:20) means they are two
 * separate classes, however consecutive their numbers - each is marked, timed and judged on its own.
 * When either time is unknown the numbers alone decide (as before), so a period without a resolvable time never
 * splits a block by accident.
 */
export function periodsTouch(prevEnd: string | null | undefined, nextStart: string | null | undefined): boolean {
  if (!prevEnd || !nextStart) return true;
  const mins = (t: string): number => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  };
  const a = mins(prevEnd);
  const b = mins(nextStart);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
  return a === b;
}
