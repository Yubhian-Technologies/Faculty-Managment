import type { DayOfWeek, LabOccupancyEntry } from "@/types";
import type { LabScheduleRow, PeriodBandDto } from "@/components/labs/labsApi";

// What the weekly lab view shows, as plain functions over the API's answer - so the rules ("what is in this cell",
// "which labs are free now") are tested here and the component only draws them. Times are minutes since midnight.

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && bStart < aEnd;

const hasTime = (e: LabOccupancyEntry): e is LabOccupancyEntry & { startMinutes: number; endMinutes: number } =>
  e.startMinutes != null && e.endMinutes != null;

/** Entries holding the lab at any time inside `band` on `day`. Two from different sections is a clash. */
export function entriesInBand(entries: readonly LabOccupancyEntry[], day: string, band: PeriodBandDto): LabOccupancyEntry[] {
  return entries.filter((e) => e.day === day && hasTime(e) && overlaps(e.startMinutes, e.endMinutes, band.start, band.end));
}

export const isClashCell = (cell: readonly LabOccupancyEntry[]): boolean => new Set(cell.map((e) => e.sectionId)).size > 1;

/** Entries whose clock time could not be resolved (their course-year has no period timing): shown in a note, never lost. */
export const unplacedEntries = (entries: readonly LabOccupancyEntry[]): LabOccupancyEntry[] => entries.filter((e) => !hasTime(e));

export interface Utilisation { booked: number; total: number; percent: number }

/** How many of the lab's (day x band) cells are in use this week. */
export function utilisation(row: Pick<LabScheduleRow, "entries">, bands: readonly PeriodBandDto[], days: readonly string[]): Utilisation {
  const total = bands.length * days.length;
  let booked = 0;
  for (const day of days) for (const band of bands) if (entriesInBand(row.entries, day, band).length > 0) booked++;
  return { booked, total, percent: total === 0 ? 0 : Math.round((booked / total) * 100) };
}

const WEEKDAYS: (DayOfWeek | null)[] = [null, "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** The college's day and minute-of-day right now (IST; every college runs on it). Sunday is null. */
export function nowInIst(date: Date = new Date()): { day: DayOfWeek | null; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day: WEEKDAYS[weekday] ?? null, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** Labs with nothing booked at this minute. `null` day (Sunday) or a day the college does not teach means none are "in use". */
export function freeRightNow(rows: readonly LabScheduleRow[], now: { day: DayOfWeek | null; minutes: number }): LabScheduleRow[] {
  const day = now.day;
  if (!day) return [...rows];
  return rows.filter((r) => !r.entries.some((e) => e.day === day && hasTime(e) && e.startMinutes <= now.minutes && now.minutes < e.endMinutes));
}

/** Labs free in `band` on `day` - the "which laboratory can I use then" answer. */
export function freeLabsInBand(rows: readonly LabScheduleRow[], day: string, band: PeriodBandDto): LabScheduleRow[] {
  return rows.filter((r) => entriesInBand(r.entries, day, band).length === 0);
}

/** Labs visible to a department: it owns them or they are shared with it. An empty department means every lab. */
export function labsForDepartment(rows: readonly LabScheduleRow[], department: string): LabScheduleRow[] {
  return department ? rows.filter((r) => r.lab.department === department || r.lab.sharedWith.includes(department)) : [...rows];
}

/** Departments that own or are shown labs, for the filter. */
export function departmentsOf(rows: readonly LabScheduleRow[]): string[] {
  return Array.from(new Set(rows.flatMap((r) => [r.lab.department, ...r.lab.sharedWith]))).sort((a, b) => a.localeCompare(b));
}

export const labTitle = (row: Pick<LabScheduleRow, "lab">): string => (row.lab.roomCode ? `${row.lab.roomCode} ${row.lab.name}` : row.lab.name);

/** "Lab In-charge: A, B · Lab Programmer: C" ("" when nobody is named). */
export function staffLine(row: Pick<LabScheduleRow, "lab">): string {
  const byRole = new Map<string, string[]>();
  for (const s of row.lab.staff) byRole.set(s.roleLabel, [...(byRole.get(s.roleLabel) ?? []), s.personName]);
  return [...byRole].map(([role, names]) => `${role}: ${names.join(", ")}`).join(" · ");
}

const TINTS = [
  "bg-sky-100 text-sky-900 border-sky-200",
  "bg-violet-100 text-violet-900 border-violet-200",
  "bg-amber-100 text-amber-900 border-amber-200",
  "bg-rose-100 text-rose-900 border-rose-200",
  "bg-teal-100 text-teal-900 border-teal-200",
  "bg-indigo-100 text-indigo-900 border-indigo-200",
] as const;

/** The same section always gets the same tint, so a 3-period lab block reads as one block across its periods. */
export function tintFor(sectionId: string): string {
  let h = 0;
  for (let i = 0; i < sectionId.length; i++) h = (h * 31 + sectionId.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}
