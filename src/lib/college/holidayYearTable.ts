// The printed holiday-list layout: January to December, one row per date, an empty month kept (shown as NIL).
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface HolidayDateRow<T> { ymd: string; weekday: string; items: T[] }

/**
 * One year's holidays as the printed list shows them: special ones apart; of the rest, those on a Sunday get their
 * own table. No kind stored = general.
 */
export function splitHolidays<T extends { ymd: string; holidayKind?: "GENERAL" | "SPECIAL" }>(items: T[], year: string) {
  const inYear = items.filter((h) => h.ymd.startsWith(`${year}-`)).sort((a, b) => a.ymd.localeCompare(b.ymd));
  const isSunday = (h: T) => new Date(`${h.ymd}T00:00:00Z`).getUTCDay() === 0;
  const general = inYear.filter((h) => h.holidayKind !== "SPECIAL");
  return {
    regular: general.filter((h) => !isSunday(h)),
    sunday: general.filter(isSunday),
    special: inYear.filter((h) => h.holidayKind === "SPECIAL"),
  };
}

/** `items` carry their date as "YYYY-MM-DD" in `ymd`. Several holidays on one date share a row. */
export function holidayYearTable<T extends { ymd: string }>(items: T[], year: string): { month: string; rows: HolidayDateRow<T>[] }[] {
  return MONTHS.map((month, i) => {
    const prefix = `${year}-${String(i + 1).padStart(2, "0")}-`;
    const byDate = new Map<string, T[]>();
    for (const it of items) {
      if (it.ymd.startsWith(prefix)) byDate.set(it.ymd, [...(byDate.get(it.ymd) ?? []), it]);
    }
    const rows = [...byDate.keys()].sort().map((ymd) => ({
      ymd,
      weekday: new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" }),
      items: byDate.get(ymd)!,
    }));
    return { month, rows };
  });
}

/** Calendar years a break can be set for: next year back to two years ago, newest first. `today` is "YYYY-MM-DD". */
export function recentCalendarYears(today: string): string[] {
  const y = Number(today.slice(0, 4));
  return [y + 1, y, y - 1, y - 2].map(String);
}
