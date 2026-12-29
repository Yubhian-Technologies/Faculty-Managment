// The day a dashboard shows (the date box at the top of the Principal / VP, College Office, HOD and Faculty
// dashboards). Only the day's figures follow it; semester / month figures and everything waiting for the person
// (approvals, Needs Your Attention, check-in / out, Mark Attendance) always stay on today.

/** How far back the date box goes (about one academic year). */
export const DASHBOARD_DAYS_BACK = 400;

/** "YYYY-MM-DD" shifted by `days` (calendar days, no time zone involved). */
export function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** The earliest day the date box offers. */
export const earliestDashboardDay = (today: string) => shiftDay(today, -DASHBOARD_DAYS_BACK);

/**
 * The day asked for, when it is a real past day inside the window; null = today (no date, today itself, a later day,
 * a malformed value, or one too far back).
 */
export function pastDashboardDay(raw: string | null | undefined, today: string): string | null {
  const v = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  if (shiftDay(v, 0) !== v) return null; // 2026-02-30 and the like
  if (v >= today || v < earliestDashboardDay(today)) return null;
  return v;
}
