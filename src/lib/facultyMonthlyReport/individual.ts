import type { FacultyMonthlyRow, SessionLite } from "./rules";

// One person's month, day by day (the Individual Report): attendance, leave, permissions and the classes posted.
// Pure helpers; individualServer.ts loads the data.

export interface IndividualClass { period: number; subject: string; section: string; tags: string[] }
export interface IndividualPermission { from: string; to: string; minutes: number; reason: string }
export interface IndividualDay {
  date: string; // YYYY-MM-DD
  weekday: string;
  /** Attendance status as the reports name it ("Present", "Absent", "Holiday", ...); "" = nothing judged (future / before registration). */
  status: string;
  checkIn: string;
  checkOut: string;
  late: boolean;
  /** "Casual Leave" etc. on a leave day. */
  leave: string;
  permissions: IndividualPermission[];
  classes: IndividualClass[];
}
export interface IndividualReport {
  year: number;
  month: number;
  person: { uid: string; name: string; department: string; role: string };
  summary: FacultyMonthlyRow;
  days: IndividualDay[];
}

export const STATUS_LABEL: Record<string, string> = {
  PRESENT: "Present", ABSENT: "Absent (LOP)", NOT_CHECKED_IN: "Not Checked In", NOT_CHECKED_OUT: "Not Checked Out", HALF_DAY: "Half Day", ON_LEAVE: "On Leave", ON_DUTY: "On Duty",
  HOLIDAY: "Holiday", WEEKEND: "Holiday", NOT_MARKED: "", NOT_REGISTERED: "",
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const weekdayOf = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

export interface ClassSessionLite extends SessionLite {
  date?: string;
  periodNumber?: number;
  subjectName?: string;
  sectionName?: string;
}

/** The tags a posted class carries, for the day list. */
export function classTags(s: SessionLite): string[] {
  const tags: string[] = [];
  if (s.substituteForFacultyId) tags.push("Substitute");
  if (s.classAdjustment) tags.push("Adjusted");
  if (s.lateMark) tags.push("Marked Late");
  if (s.markedOffline) tags.push("Offline");
  if (s.postedBy === "OFFICE") tags.push("By Office");
  return tags;
}

export const classText = (c: IndividualClass) => `P${c.period} ${c.subject}${c.section ? ` (${c.section})` : ""}${c.tags.length ? ` [${c.tags.join(", ")}]` : ""}`;
export const permissionText = (p: IndividualPermission) => `Permission ${p.from}-${p.to}${p.reason ? `: ${p.reason}` : ""}`;

/** Every date of the month, with what each source holds for it. */
export function buildDays(
  year: number,
  month: number,
  records: Map<string, { status: string; checkIn?: string; checkOut?: string; late: boolean; leaveId?: string }>,
  leaveLabel: (id: string) => string,
  permissions: Map<string, IndividualPermission[]>,
  classes: Map<string, IndividualClass[]>
): IndividualDay[] {
  const last = new Date(year, month, 0).getDate();
  const days: IndividualDay[] = [];
  for (let d = 1; d <= last; d++) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const rec = records.get(date);
    days.push({
      date,
      weekday: weekdayOf(date),
      status: rec ? (STATUS_LABEL[rec.status] ?? rec.status) : "",
      checkIn: rec?.checkIn ?? "",
      checkOut: rec?.checkOut ?? "",
      late: !!rec?.late,
      leave: rec?.leaveId ? leaveLabel(rec.leaveId) : "",
      permissions: permissions.get(date) ?? [],
      classes: (classes.get(date) ?? []).sort((a, b) => a.period - b.period),
    });
  }
  return days;
}
