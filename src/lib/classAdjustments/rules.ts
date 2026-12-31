import type { ClassAdjustmentLeg, TimetableSlot } from "@/types";

// Pure rules of "Adjust / Swap a Class" (types/classAdjustment.ts). No Firestore here.

/** How far ahead an adjustment may be arranged (days after today). */
export const MAX_DAYS_AHEAD = 14;
export const MAX_REASON = 300;

/** A leg in force on a date, with the adjustment it belongs to. */
export interface LegInForce extends ClassAdjustmentLeg {
  adjustmentId: string;
  /** The period handed over is a lab (read from the subject when the legs are loaded): the taker marks the GIVER's lab
   *  and batch, attendance only - not their own subject, which would lose the batch and clash with a parallel lab. */
  giverLab?: boolean;
}

/** The teaching assignment the period is recorded under: the taker's own, or the giver's for a lab. */
export const legAssignmentId = (leg: Pick<LegInForce, "giverLab" | "fromAssignmentId" | "toAssignmentId">): string =>
  leg.giverLab ? leg.fromAssignmentId : leg.toAssignmentId;

/** What a period handed over carries, so lists and the attendance write can tell it apart. */
export interface AdjustedFrom {
  /** The class adjustment's id, or "LEAVE" for a leave substitute teaching their own subject. */
  adjustmentId: string;
  fromFacultyId: string;
  fromFacultyName: string;
  fromSubjectName: string;
  /** A lab handed over: marked under the giver's lab, attendance only. */
  lab?: boolean;
}

export type AdjustableSlot = TimetableSlot & { id: string; adjustedFrom?: AdjustedFrom };

function samePlacement(slot: Pick<TimetableSlot, "sectionId" | "day" | "periodNumber" | "subjectId" | "facultyId">, leg: ClassAdjustmentLeg): boolean {
  // A republished timetable recreates slots with new ids - the placement still identifies the period.
  return slot.sectionId === leg.sectionId && slot.day === leg.day && slot.periodNumber === leg.periodNumber
    && slot.subjectId === leg.fromSubjectId && slot.facultyId === leg.fromFacultyId;
}

/** True when `slot` is a period its own faculty handed to someone else on that date. */
export function isGivenAway(slot: Pick<TimetableSlot, "sectionId" | "day" | "periodNumber" | "subjectId" | "facultyId"> & { id: string }, legs: LegInForce[]): boolean {
  return legs.some((l) => l.fromFacultyId === slot.facultyId && (l.slotId === slot.id || samePlacement(slot, l)));
}

/**
 * The hand-over that also takes `slot` away from a CO-FACULTY of the giver: one theory class two faculty share (same
 * section, day, period and subject), given by one of them to a colleague who teaches another subject in it. The whole
 * class is then with that colleague, so it is not the co-faculty's to mark either (it would count the students twice).
 * Never for lab batches, elective batches or counselling (each faculty has their own students there), nor for the
 * co-faculty who is the taker.
 */
export function coFacultyHandOver(
  slot: Pick<TimetableSlot, "sectionId" | "day" | "periodNumber" | "subjectId" | "facultyId" | "labBatch"> & { electiveBatch?: string; counsellorUid?: string },
  legs: LegInForce[],
): LegInForce | undefined {
  if (slot.labBatch || slot.electiveBatch || slot.counsellorUid) return undefined;
  return legs.find((l) => !l.giverLab && !l.elective && l.fromFacultyId !== slot.facultyId && l.toFacultyId !== slot.facultyId
    && l.toSubjectId !== l.fromSubjectId && l.sectionId === slot.sectionId && l.day === slot.day
    && l.periodNumber === slot.periodNumber && l.fromSubjectId === slot.subjectId);
}

export const coFacultyHandOverMessage = (leg: Pick<LegInForce, "fromFacultyName" | "toFacultyName" | "toSubjectName">): string =>
  `${leg.fromFacultyName} gave this class to ${leg.toFacultyName} (${leg.toSubjectName}) through Adjust a Class.`;

/** The period as the taker teaches it: the giver's slot, with the taker's own assignment and subject. */
export function virtualSlotFor(leg: LegInForce, collegeId: string): AdjustableSlot {
  return {
    id: `${leg.slotId}__adj_${leg.adjustmentId}`,
    collegeId,
    department: leg.department,
    assignmentId: legAssignmentId(leg),
    facultyId: leg.toFacultyId,
    facultyName: leg.toFacultyName,
    courseId: leg.courseId,
    year: leg.year,
    ...(leg.semester != null ? { semester: leg.semester } : {}),
    sectionId: leg.sectionId,
    subjectId: leg.giverLab ? leg.fromSubjectId : leg.toSubjectId,
    subjectName: leg.giverLab ? leg.fromSubjectName : leg.toSubjectName,
    day: leg.day,
    periodNumber: leg.periodNumber,
    ...(leg.classroom ? { classroom: leg.classroom } : {}),
    // An elective batch stays an elective batch for the colleague: the same group / batch fields fold it into one card.
    ...(leg.elective ? { electiveGroupId: leg.elective.groupId, electiveBatch: leg.elective.batch, ...(leg.elective.displayCode ? { displayCode: leg.elective.displayCode } : {}) } : {}),
    adjustedFrom: {
      adjustmentId: leg.adjustmentId,
      fromFacultyId: leg.fromFacultyId,
      fromFacultyName: leg.fromFacultyName,
      fromSubjectName: leg.fromSubjectName,
      ...(leg.giverLab ? { lab: true } : {}),
    },
  } as AdjustableSlot;
}

/**
 * A faculty member's periods on the date after the adjustments in force: periods they (or a co-faculty of the same
 * class, see coFacultyHandOver) handed over are dropped, periods handed to them are added (as their own subject). `onlyAssignmentId` keeps just that assignment's
 * added periods (the attendance write gate).
 */
export function applyAdjustments<T extends TimetableSlot & { id: string }>(
  ownSlots: T[],
  legs: LegInForce[],
  facultyId: string,
  collegeId: string,
  opts: { onlyAssignmentId?: string } = {},
): (T | AdjustableSlot)[] {
  if (legs.length === 0) return ownSlots;
  const kept: (T | AdjustableSlot)[] = ownSlots.filter((s) => !isGivenAway(s, legs) && !coFacultyHandOver(s, legs));
  for (const leg of legs) {
    if (leg.toFacultyId !== facultyId) continue;
    if (opts.onlyAssignmentId && legAssignmentId(leg) !== opts.onlyAssignmentId) continue;
    kept.push(virtualSlotFor(leg, collegeId));
  }
  return kept;
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Two clock ranges ("HH:MM") share any minute. */
export function overlaps(a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }): boolean {
  if (!a.startTime || !a.endTime || !b.startTime || !b.endTime) return false;
  return toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime);
}

/** The first of `periods` that clashes with `window`, ignoring the slots in `ignore` (the ones being swapped). */
/**
 * The colleague's periods that are NOT a clash with a period `giverId` hands over at `window`: classes they already took
 * from that same person at that very time. A faculty member who teaches several classes in one period (III CSE-C, III CSE-D
 * and the two combined, all SPM) hands them over as one lesson, so taking the second class while holding the first is not
 * being in two places. A class of the colleague's own, or one taken from somebody else, still clashes.
 */
export function siblingHandOvers<P extends { adjustedFrom?: { fromFacultyId: string }; startTime: string; endTime: string; slot: { id: string } }>(
  periods: P[], giverId: string, window: { startTime: string; endTime: string },
): string[] {
  return periods
    .filter((p) => p.adjustedFrom?.fromFacultyId === giverId && p.startTime === window.startTime && p.endTime === window.endTime)
    .map((p) => `adj_${p.slot.id}`);
}

export function clashWith<P extends { slotId: string; startTime: string; endTime: string }>(
  periods: P[], window: { startTime: string; endTime: string }, ignore: string[] = [],
): P | null {
  return periods.find((p) => !ignore.includes(p.slotId) && overlaps(p, window)) ?? null;
}

/** A date an adjustment can be arranged for: today up to MAX_DAYS_AHEAD days on. Returns an error message or null. */
export function dateProblem(date: string, today: string, maxAhead: number | null = MAX_DAYS_AHEAD): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Select a date.";
  if (date < today) return "A class can only be adjusted for today or a later date.";
  // maxAhead null = no limit (an HOD arranging for their faculty).
  if (maxAhead == null) return null;
  const max = new Date(`${today}T00:00:00Z`);
  max.setUTCDate(max.getUTCDate() + maxAhead);
  if (date > max.toISOString().slice(0, 10)) return `A class can be adjusted up to ${maxAhead} days ahead.`;
  return null;
}

/** "Period 3 (10:40-11:30)" */
export function periodLabel(p: { periodNumber: number; startTime?: string; endTime?: string }): string {
  return p.startTime && p.endTime ? `Period ${p.periodNumber} (${p.startTime}-${p.endTime})` : `Period ${p.periodNumber}`;
}

/** The lock doc id that keeps one period in at most one open adjustment. */
export function slotLockId(date: string, leg: Pick<ClassAdjustmentLeg, "sectionId" | "day" | "periodNumber" | "fromFacultyId">): string {
  return `${date}__${leg.sectionId}__${leg.day}__P${leg.periodNumber}__${leg.fromFacultyId}`;
}

/** Which elective batch period a slot is (group | batch | period), or null for an ordinary period. */
export function electiveKeyOf(s: { electiveGroupId?: string; electiveBatch?: string; periodNumber: number }): string | null {
  return s.electiveGroupId && s.electiveBatch ? `${s.electiveGroupId}|${s.electiveBatch}|${s.periodNumber}` : null;
}

/**
 * Folds a faculty member's periods into the units that are handed over: the slots of one elective batch period (one per
 * section its students sit in) become ONE unit, every other period is a unit of its own. Order of first appearance is kept.
 */
export function foldElectivePeriods<T extends { slot: { electiveGroupId?: string; electiveBatch?: string; periodNumber: number } }>(periods: T[]): T[][] {
  const units: T[][] = [];
  const byKey = new Map<string, T[]>();
  for (const p of periods) {
    const key = electiveKeyOf(p.slot);
    if (!key) { units.push([p]); continue; }
    const unit = byKey.get(key);
    if (unit) unit.push(p);
    else { const u = [p]; byKey.set(key, u); units.push(u); }
  }
  return units;
}

/** The subject a colleague teaches in a section they take over: theory first, then by name. Never CRT: a CRT period
 *  given to someone (lib/crt) is not a subject of theirs - counting it recorded a covered theory class as CRT. */
export function pickOwnAssignment<A extends { subjectType?: string; subjectName?: string; crt?: boolean }>(all: A[]): A | null {
  const list = all.filter((a) => !a.crt);
  if (!list.length) return null;
  const rank = (a: A) => (a.subjectType === "THEORY" || !a.subjectType ? 0 : 1);
  return [...list].sort((x, y) => rank(x) - rank(y) || (x.subjectName ?? "").localeCompare(y.subjectName ?? ""))[0];
}

// ---------------------------------------------------------------------------------------------------------------
// Cross-day swap: a swap's two legs may fall on two different days (`leg.date`). `ClassAdjustment.date` is the earlier
// day and `swapDate` (only then) the later one; records made before this have neither a leg date nor a swapDate.

/** The day a leg applies to: its own `date`, else the adjustment's. */
export const legDateOf = (a: { date: string }, leg: { date?: string }): string => leg.date ?? a.date;

/** The last day any leg of the adjustment falls on. */
export const lastDateOf = (a: { date: string; swapDate?: string }): string => (a.swapDate && a.swapDate > a.date ? a.swapDate : a.date);

/** The adjustment's distinct leg days, earliest first. */
export function adjustmentDates(a: { date: string; legs: { date?: string }[] }): string[] {
  return [...new Set(a.legs.map((l) => legDateOf(a, l)))].sort();
}

/** The earlier / later of the two days of a swap, as stored on the adjustment (`swapDate` only when they differ). */
export function storedDates(first: string, second?: string): { date: string; swapDate?: string } {
  if (!second || second === first) return { date: first };
  return first < second ? { date: first, swapDate: second } : { date: second, swapDate: first };
}

/**
 * The day a swap's return period falls on, judged by itself (the first day has its own check in `dateProblem`):
 * today or later, and within the same window. `maxAhead` null = no limit (an HOD arranging).
 */
export function returnDateProblem(date: string, today: string, maxAhead: number | null = MAX_DAYS_AHEAD): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return "Select a date for the period taken in return.";
  if (date < today) return "The period taken in return can only be on today or a later date.";
  if (maxAhead == null) return null;
  const max = new Date(`${today}T00:00:00Z`);
  max.setUTCDate(max.getUTCDate() + maxAhead);
  if (date > max.toISOString().slice(0, 10)) return `The period taken in return can be up to ${maxAhead} days ahead.`;
  return null;
}

/** A request still waiting after its date (`date` = the earliest day) can no longer be accepted. The daily job
 *  cancels these; until it has, the screen must not offer Accept. */
export function isLapsedRequest(a: { status: string; date: string }, today: string): boolean {
  return a.status === "PENDING" && a.date < today;
}
