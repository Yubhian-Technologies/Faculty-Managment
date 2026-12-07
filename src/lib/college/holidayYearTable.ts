// The printed holiday-list layout: January to December, one row per date, an empty month kept (shown as NIL).
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface HolidayDateRow<T> { ymd: string; weekday: string; items: T[] }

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
