// Which class periods a college event takes a registered student away from. Pure: the timings come from the caller.
//
// The event runs from `startAt` to `endAt` ("YYYY-MM-DDTHH:mm", IST). The first day is covered from the start time, the last day
// until the end time, every day between all day. A period is covered when it OVERLAPS that window (not only when it starts
// inside it), so a 10:30-11:30 workshop covers the 10:00-11:00 and the 11:00-12:00 periods.

export interface PeriodSpan { period: number; startTime: string; endTime: string }
export interface EventDayCover { date: string; periods: number[] }

/** Longest event we write class cover for (days); a longer one is covered for its first days only. */
export const MAX_COVER_DAYS = 31;

const minutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

export const eventDates = (startAt: string, endAt: string): string[] => {
  const from = startAt.slice(0, 10), to = endAt.slice(0, 10);
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); out.length < MAX_COVER_DAYS; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10);
    if (key > to) break;
    out.push(key);
  }
  return out;
};

export function eventPeriods(timings: readonly PeriodSpan[], startAt: string, endAt: string): EventDayCover[] {
  const startDay = startAt.slice(0, 10), endDay = endAt.slice(0, 10);
  const out: EventDayCover[] = [];
  for (const date of eventDates(startAt, endAt)) {
    const from = date === startDay ? minutes(startAt.slice(11, 16)) : 0;
    const to = date === endDay ? minutes(endAt.slice(11, 16)) : 24 * 60;
    const periods = timings.filter((p) => minutes(p.startTime) < to && minutes(p.endTime) > from).map((p) => p.period).sort((a, b) => a - b);
    if (periods.length) out.push({ date, periods });
  }
  return out;
}
