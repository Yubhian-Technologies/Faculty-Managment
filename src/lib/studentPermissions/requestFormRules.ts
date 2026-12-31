import type { DateWindow } from "./calendarWindow";
import { calendarError, MAX_REQUEST_DAYS } from "./rules";

// The request form's rules as plain functions: dates, which periods are sent, what is wrong and what is still missing. The
// form (useRequestForm) only holds what the person typed; the server re-checks everything on submit.

const DAY_MS = 86_400_000;
/** The most days the form lists one by one for per-day periods. */
export const MAX_PER_DAY_LISTED = 60;

export const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Hours from now to the start of `fromDate` (IST). Negative = already under way / past; null for a date that is not complete. */
export function hoursUntil(fromDate: string, now = Date.now()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return null;
  return (new Date(`${fromDate}T00:00:00+05:30`).getTime() - now) / 3_600_000;
}

/** Calendar days from `fromDate` to `toDate`, both counted; 0 when a date is missing or the range is backwards. */
export function daysBetween(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate || toDate < fromDate) return 0;
  return Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS) + 1;
}

/** Every calendar day of the request (the server drops holidays and Sundays); only for a short, valid range. */
export function dayListOf(fromDate: string, days: number): string[] {
  if (!days || days > MAX_PER_DAY_LISTED) return [];
  return Array.from({ length: days }, (_, i) => new Date(Date.parse(fromDate) + i * DAY_MS).toISOString().slice(0, 10));
}

export interface FormValues {
  categoryId: string;
  eventLocation: "" | "INTERNAL" | "EXTERNAL";
  otherCategory: string;
  title: string;
  description: string;
  fromDate: string;
  toDate: string;
  allPeriods: boolean;
  periods: number[];
  /** The person asked for different periods on different days. */
  perDay: boolean;
  byDate: Record<string, number[]>;
  proofCount: number;
  studentCount: number;
}

export interface FormContext {
  mode: "student" | "faculty";
  /** The student's academic calendar; null when it is not known here (faculty), where the server checks it. */
  calendar: DateWindow | null;
  needsProof: boolean;
}

export const isOtherCategory = (categoryId: string) => categoryId.startsWith("other");

/** Different periods per day apply only when Whole day is off, the option is on and there is more than one day. */
export const isPerDay = (v: Pick<FormValues, "allPeriods" | "perDay">, dayList: readonly string[]) => !v.allPeriods && v.perDay && dayList.length > 1;

/** True when per-day periods are on and some day has none chosen. */
export const hasEmptyDay = (v: Pick<FormValues, "allPeriods" | "perDay" | "byDate">, dayList: readonly string[]) =>
  isPerDay(v, dayList) && dayList.some((d) => !v.byDate[d]?.length);

/** The periods the request carries: every period, or the union of the days' choices, or the chosen ones. */
export function periodsToSend(v: Pick<FormValues, "allPeriods" | "periods" | "perDay" | "byDate">, dayList: readonly string[]): "ALL" | number[] {
  if (v.allPeriods) return "ALL";
  if (isPerDay(v, dayList)) return Array.from(new Set(dayList.flatMap((d) => v.byDate[d] ?? []))).sort((a, b) => a - b);
  return v.periods;
}

/** What is wrong with what has been typed so far (shown while filling in). */
export function formProblems(v: FormValues, ctx: FormContext): string[] {
  const days = daysBetween(v.fromDate, v.toDate);
  const dayList = dayListOf(v.fromDate, days);
  const out: string[] = [];
  if (v.categoryId && isOtherCategory(v.categoryId) && !v.otherCategory.trim()) out.push("Specify the custom permission type");
  if (v.title && !v.title.trim()) out.push("Add a short title");
  if (v.fromDate && v.toDate && v.toDate < v.fromDate) out.push("The end date cannot be before the start date");
  if (v.fromDate && v.toDate && v.toDate >= v.fromDate) {
    if (days > MAX_REQUEST_DAYS) out.push(`At most ${MAX_REQUEST_DAYS} days per request`);
    const outside = calendarError(v.fromDate, v.toDate, ctx.calendar);
    if (outside) out.push(outside);
  }
  if (!v.allPeriods && !isPerDay(v, dayList) && v.periods.length === 0) out.push("Choose the periods, or pick Whole day");
  return out;
}

/** The first thing that still blocks sending, or null when the request can be sent. */
export function requiredMissing(v: FormValues, ctx: FormContext): string | null {
  const days = daysBetween(v.fromDate, v.toDate);
  const dayList = dayListOf(v.fromDate, days);
  if (!v.categoryId) return "Choose a permission type";
  if (isOtherCategory(v.categoryId) && !v.otherCategory.trim()) return "Specify the custom permission type";
  if (!v.eventLocation) return "Select the event location";
  if (!v.title.trim()) return "Add a short title";
  if (!v.description.trim()) return "Describe the purpose";
  if (!v.fromDate || !v.toDate || v.toDate < v.fromDate) return "Check the dates";
  if (!v.allPeriods && !isPerDay(v, dayList) && v.periods.length === 0) return "Choose the periods, or pick Whole day";
  if (hasEmptyDay(v, dayList)) return "Choose at least one period for every day";
  if (ctx.needsProof && v.proofCount === 0) return "Attach proof (an invitation, registration or letter)";
  if (ctx.mode === "faculty" && v.studentCount === 0) return "Select at least one student";
  return null;
}
