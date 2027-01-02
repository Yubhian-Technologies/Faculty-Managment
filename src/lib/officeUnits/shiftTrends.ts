// One shift's month: who was on it each day and how they came in. Pure, so it is tested without a database; the route
// (api/college/office-units/shifts) reads the attendance. Shift assignments are not kept by date, so past days use
// today's timetable.

import { shiftOfPerson, type OfficeUnitConfig } from "./config";

/** How one person's day on the shift went. "none" = nothing recorded (yet). */
export type DayMark = "onTime" | "late" | "halfDay" | "onDuty" | "leave" | "absent" | "missed" | "holiday" | "none";

export interface DayRecord { date: string; status: string; checkIn?: string; checkOut?: string; late?: boolean }
export interface ShiftDay { date: string; mark: DayMark; checkIn?: string; checkOut?: string }
export interface ShiftCounts { onTime: number; late: number; halfDay: number; onDuty: number; leave: number; absent: number; missed: number }
export interface ShiftPerson { uid: string; name: string; designation: string; days: ShiftDay[]; counts: ShiftCounts }
export interface ShiftTrends {
  /** One entry per day of the month up to today: how many of the shift were in each state. */
  days: ({ date: string; expected: number } & ShiftCounts)[];
  people: ShiftPerson[];
  totals: ShiftCounts;
  /** Share of arrivals that were on time, 0-100; null before anyone has arrived. */
  onTimeRate: number | null;
}

const zero = (): ShiftCounts => ({ onTime: 0, late: 0, halfDay: 0, onDuty: 0, leave: 0, absent: 0, missed: 0 });

export function markOf(record: DayRecord | undefined): DayMark {
  switch (record?.status) {
    case "PRESENT": return record.late ? "late" : "onTime";
    case "HALF_DAY": return "halfDay";
    case "ON_DUTY": return "onDuty";
    case "ON_LEAVE": return "leave";
    case "ABSENT": return "absent";
    case "NOT_CHECKED_IN":
    case "NOT_CHECKED_OUT": return "missed";
    case "HOLIDAY": return "holiday";
    default: return "none";
  }
}

/** The dates of `month` ("YYYY-MM") up to and including `today`. */
export function monthDates(month: string, today: string): string[] {
  const [year, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`).filter((date) => date <= today);
}

export function shiftTrends(input: {
  shiftId: string;
  config: OfficeUnitConfig | undefined;
  month: string;
  today: string;
  members: readonly { uid: string; name: string; designation: string }[];
  records: ReadonlyMap<string, readonly DayRecord[]>;
}): ShiftTrends {
  const { shiftId, config, month, today, members, records } = input;
  const dates = monthDates(month, today);
  const days = dates.map((date) => ({ date, expected: 0, ...zero() }));
  const totals = zero();

  const people = members.map((member) => {
    const byDate = new Map((records.get(member.uid) ?? []).map((r) => [r.date, r]));
    const counts = zero();
    const own: ShiftDay[] = [];
    dates.forEach((date, i) => {
      if (shiftOfPerson(config, member.uid, date)?.id !== shiftId) return;
      const record = byDate.get(date);
      const mark = markOf(record);
      own.push({ date, mark, ...(record?.checkIn ? { checkIn: record.checkIn } : {}), ...(record?.checkOut ? { checkOut: record.checkOut } : {}) });
      if (mark === "holiday") return;
      days[i].expected += 1;
      if (mark === "none") return;
      counts[mark] += 1;
      days[i][mark] += 1;
      totals[mark] += 1;
    });
    return { uid: member.uid, name: member.name, designation: member.designation, days: own, counts };
  });

  const arrived = totals.onTime + totals.late;
  return { days, people, totals, onTimeRate: arrived ? Math.round((totals.onTime / arrived) * 100) : null };
}
