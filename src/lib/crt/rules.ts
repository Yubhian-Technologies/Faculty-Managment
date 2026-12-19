// CRT (Campus Recruitment Training) overlay: pure rules. A CRT item puts a teacher (faculty or supporting staff) into a
// period of the section: on top of the regular subject when the cell holds one, or on its own in an empty period.
// Nothing here reads the database.

export const CRT_TOPIC = "CRT";
export type CrtMarkerType = "FACULTY" | "STAFF";

export interface CrtItem {
  id: string;
  day: string;
  periodNumber: number;
  markerType: CrtMarkerType;
  /** facultyMembers / supportingStaff document id. */
  markerId: string;
  markerUid: string;
  markerName: string;
  /** true (default): the marker's attendance is also the subject's attendance for that period. */
  countsForSubject: boolean;
  /** true: the subject faculty's weekly load drops by this period while the item is active. */
  replacesSubjectLoad: boolean;
  /** true: the period shows only CRT - the subject is off the timetable and off its faculty's Mark Attendance. */
  replacesInTimetable?: boolean;
  /**
   * true: this CRT period is an ordinary row in the marker's Teaching Assignments / Teaching Load (counted in their weekly
   * load) and shows in their individual timetable. false (the default, and how every older item reads): it stays off those,
   * like any "not in teaching load" subject. Only a faculty marker can have it - supporting staff have no teaching load.
   */
  inTeachingLoad?: boolean;
  /** YYYY-MM-DD, inclusive; absent = the whole semester. */
  fromDate?: string;
  toDate?: string;
}

export type CrtIssueCode =
  | "BAD_CELL" | "BAD_MARKER" | "BAD_DATES" | "CELL_HAS_CRT" | "MARKER_TEACHES_HERE";

export interface CrtIssue { code: CrtIssueCode; message: string; blocking: boolean }

const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Days are stored the way the timetable stores them (DayOfWeek).
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

export const cellKey = (day: string, periodNumber: number) => `${day}:${periodNumber}`;

/** Normalises a request body into an item, or says what is wrong. */
export function cleanItem(raw: Partial<CrtItem> & { id?: string }): { item?: CrtItem; issues: CrtIssue[] } {
  const issues: CrtIssue[] = [];
  const day = String(raw.day ?? "");
  const periodNumber = Number(raw.periodNumber);
  if (!DAYS.includes(day) || !Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 12) {
    issues.push({ code: "BAD_CELL", message: "Select a day and a period.", blocking: true });
  }
  if ((raw.markerType !== "FACULTY" && raw.markerType !== "STAFF") || !raw.markerId || !raw.markerUid) {
    issues.push({ code: "BAD_MARKER", message: "Select the faculty or supporting staff who will handle CRT. They need a login.", blocking: true });
  }
  const fromDate = raw.fromDate ? String(raw.fromDate) : undefined;
  const toDate = raw.toDate ? String(raw.toDate) : undefined;
  if ((fromDate && !ISO.test(fromDate)) || (toDate && !ISO.test(toDate)) || (fromDate && toDate && fromDate > toDate)) {
    issues.push({ code: "BAD_DATES", message: "Enter valid dates; the end date cannot be before the start date.", blocking: true });
  }
  if (issues.some((i) => i.blocking)) return { issues };
  return {
    issues,
    item: {
      id: String(raw.id ?? ""), day, periodNumber, markerType: raw.markerType as CrtMarkerType,
      markerId: String(raw.markerId), markerUid: String(raw.markerUid), markerName: String(raw.markerName ?? ""),
      countsForSubject: raw.countsForSubject !== false, replacesSubjectLoad: raw.replacesSubjectLoad === true,
      replacesInTimetable: raw.replacesInTimetable === true,
      inTeachingLoad: raw.inTeachingLoad === true && raw.markerType === "FACULTY",
      ...(fromDate ? { fromDate } : {}), ...(toDate ? { toDate } : {}),
    },
  };
}

export interface CellSubjectSlot { assignmentId: string; facultyId: string; subjectId: string; kind?: string }

/** Checks a new item against the live cell. `cell` = the slots already in that day + period of the section. */
export function precheckItem(item: CrtItem, cell: CellSubjectSlot[], existing: Pick<CrtItem, "id" | "day" | "periodNumber" | "markerType" | "markerId">[]): CrtIssue[] {
  const issues: CrtIssue[] = [];
  // An empty period is allowed: CRT then runs on its own, as a subject called CRT for the students. Several faculty may
  // handle the same period; only the same person twice is refused.
  const host = cell.filter((s) => s.kind !== "CRT" && s.kind !== "COUNSELLING");
  if (existing.some((e) => e.id !== item.id && e.day === item.day && e.periodNumber === item.periodNumber && e.markerType === item.markerType && e.markerId === item.markerId)) {
    issues.push({ code: "CELL_HAS_CRT", message: "This person is already handling CRT in this period.", blocking: true });
  }
  if (host.some((s) => s.facultyId === item.markerId)) {
    issues.push({ code: "MARKER_TEACHES_HERE", message: "The selected person already teaches the subject in this period. Allowed, but check this is intended.", blocking: false });
  }
  return issues;
}

/** The slot of the regular subject that CRT attendance mirrors into. A lab with batches has several: no single host. */
export function hostOf(cell: CellSubjectSlot[]): { host?: CellSubjectSlot; reason?: "NONE" | "SEVERAL" } {
  const host = cell.filter((s) => s.kind !== "CRT" && s.kind !== "COUNSELLING");
  if (host.length === 0) return { reason: "NONE" };
  const subjects = new Set(host.map((s) => s.subjectId));
  if (subjects.size > 1 || host.length > 1) return { reason: "SEVERAL" };
  return { host: host[0] };
}

/** Is the item running on this date (IST day, YYYY-MM-DD) and weekday (MON..SUN)? */
export function activeOn(item: Pick<CrtItem, "day" | "fromDate" | "toDate">, date: string, weekday: string): boolean {
  if (item.day !== weekday) return false;
  if (item.fromDate && date < item.fromDate) return false;
  if (item.toDate && date > item.toDate) return false;
  return true;
}

export interface StoredCrtSlot { id: string; itemId: string }

/** Which slots to add / remove so the live slots match the items. One slot per item. */
export function planSync(existing: StoredCrtSlot[], items: Pick<CrtItem, "id">[]): { add: string[]; remove: string[] } {
  const want = new Set(items.map((i) => i.id));
  const have = new Set(existing.map((s) => s.itemId));
  return {
    add: items.map((i) => i.id).filter((id) => !have.has(id)),
    remove: existing.filter((s) => !want.has(s.itemId)).map((s) => s.id),
  };
}

/**
 * Weekly periods the subject faculty give up to CRT: items that replace the subject's load. A date-bounded item counts
 * only when `asOf` (YYYY-MM-DD) is inside it, so the load comes back by itself once the CRT block ends.
 */
export function loadReduction(items: Pick<CrtItem, "replacesSubjectLoad" | "fromDate" | "toDate">[], asOf: string): number {
  return items.filter((i) => i.replacesSubjectLoad && (!i.fromDate || asOf >= i.fromDate) && (!i.toDate || asOf <= i.toDate)).length;
}

/** The attendance a CRT session mirrors to the subject: same students, same marks; only when the item says so. */
export function shouldMirror(item: Pick<CrtItem, "countsForSubject">, hostFound: boolean, hostAlreadySubmitted: boolean): { mirror: boolean; why?: string } {
  if (!item.countsForSubject) return { mirror: false, why: "This CRT period is recorded separately." };
  if (!hostFound) return { mirror: false, why: "The subject for this period could not be found; CRT is recorded on its own." };
  if (hostAlreadySubmitted) return { mirror: false, why: "The subject's attendance for this period was already submitted; CRT is recorded on its own." };
  return { mirror: true };
}

export interface CrtAssignmentLike {
  crt?: boolean; isPast?: boolean; replacesSubjectLoad?: boolean; hostAssignmentId?: string; activeFrom?: string; activeTo?: string;
}

/**
 * Weekly periods each subject assignment gives up to CRT, by the SUBJECT's assignment id: CRT assignments that replace the
 * subject, are not retired, and are running on `asOf` (YYYY-MM-DD). The subject's own hoursPerWeek and its placed periods
 * never change (so the placed-versus-planned warning stays right); only the load REPORTED for the faculty drops.
 */
export function reductionByHost(list: CrtAssignmentLike[], asOf: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of list) {
    if (!a.crt || a.isPast || !a.replacesSubjectLoad || !a.hostAssignmentId) continue;
    if ((a.activeFrom && asOf < a.activeFrom) || (a.activeTo && asOf > a.activeTo)) continue;
    out.set(a.hostAssignmentId, (out.get(a.hostAssignmentId) ?? 0) + 1);
  }
  return out;
}

/** Whether a CRT assignment is active on `asOf` (YYYY-MM-DD) based on its `activeFrom`/`activeTo` bounds. */
export function isCrtAssignmentActiveOn(a: Pick<CrtAssignmentLike, "crt" | "isPast" | "activeFrom" | "activeTo">, asOf: string): boolean {
  if (!a.crt || a.isPast) return false;
  if (a.activeFrom && asOf < a.activeFrom) return false;
  if (a.activeTo && asOf > a.activeTo) return false;
  return true;
}

/** The hours reported for a subject assignment once CRT periods that replace it are taken off (never below 0). */
export const loadAfterCrt = (hoursPerWeek: number | undefined, reduced: number | undefined): number => Math.max(0, (Number(hoursPerWeek) || 0) - (reduced ?? 0));

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
/** MON..SUN of a plain YYYY-MM-DD date (calendar arithmetic, no time zone involved). */
export function weekdayOf(dateISO: string): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The dates in [from, to] (never after `today`) on which this item's CRT period falls, oldest first. */
export function expectedDates(item: Pick<CrtItem, "day" | "fromDate" | "toDate">, from: string, to: string, today: string): string[] {
  const out: string[] = [];
  const last = to < today ? to : today;
  for (let d = from; d <= last; d = addDaysISO(d, 1)) if (activeOn(item, d, weekdayOf(d))) out.push(d);
  return out;
}
