// Late Marking: a faculty member posts student attendance for one of their own periods AFTER its posting window
// closed (the college end time + extra minutes, or midnight for offline marking), for up to N days back
// (colleges/{c}/settings/attendancePosting.lateMarkDays, default 3, 0 = off), with a reason. It counts at once (no
// approval); the session carries `lateMark` and the HOD of the CLASS's (section's) department is told. Pure rules
// here; the server checks are lib/studentAttendance/lateMarkServer.ts.

import { periodsTouch } from "@/lib/timetable/periodAdjacency";

export const DEFAULT_LATE_MARK_DAYS = 3;
export const MAX_LATE_MARK_DAYS = 30;
export const MAX_LATE_REASON = 500;

export function cleanLateMarkDays(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_LATE_MARK_DAYS ? n : null;
}

/** The request's `lateMark: { reason }`, or null when absent. Throws a readable message on a blank reason. */
export function parseLateMark(raw: unknown): { reason: string } | null {
  if (raw == null || raw === false) return null;
  const reason = typeof (raw as { reason?: unknown })?.reason === "string" ? (raw as { reason: string }).reason.trim() : "";
  if (!reason) throw new Error("Enter the reason for marking this class late.");
  return { reason: reason.slice(0, MAX_LATE_REASON) };
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days from `date` to `today` (0 = today). */
export function daysBetween(date: string, today: string): number {
  return dayNumber(today) - dayNumber(date);
}

/** The dates Late Marking may reach, newest first: today and the `days` before it. */
export function lateMarkDates(today: string, days: number): string[] {
  const out: string[] = [];
  const [y, m, d] = today.split("-").map(Number);
  for (let i = 0; i <= days; i++) {
    const t = new Date(Date.UTC(y, m - 1, d - i));
    out.push(t.toISOString().slice(0, 10));
  }
  return out;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** A permission (pending or approved) that covers the whole period: the faculty member was away for it. */
export function permissionCoversPeriod(p: { fromTime: string; toTime: string }, period: { startTime: string; endTime: string }): boolean {
  return toMin(p.fromTime) <= toMin(period.startTime) && toMin(p.toTime) >= toMin(period.endTime);
}

/** Why a missed period can't be late-marked (null = it can). Order = the first reason shown. */
export function lateMarkBlock(ctx: {
  date: string;
  today: string;
  nowMinutes: number;
  days: number;
  closeTime: string;
  onLeave: boolean;
  permissionCovers: boolean;
}): string | null {
  if (ctx.days <= 0) return "Late marking is turned off for this college.";
  const back = daysBetween(ctx.date, ctx.today);
  if (back < 0) return "This class has not happened yet.";
  if (back > ctx.days) return `Late marking is allowed only up to ${ctx.days} day${ctx.days === 1 ? "" : "s"} back. Ask your HOD to correct it.`;
  if (back === 0 && ctx.nowMinutes < toMin(ctx.closeTime)) return "Posting for this class is still open - mark it the usual way.";
  if (ctx.onLeave) return "You were on approved leave for this class.";
  if (ctx.permissionCovers) return "You had a permission for the whole of this class, so it was not yours to take.";
  return null;
}

export const lateMarkTypeLabel = "Marked Late";

export interface MissedPeriodLike {
  date: string;
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  sectionId: string;
  sectionName?: string;
  department: string;
  year: number;
  draft: boolean;
  blocked?: string;
  subjectType?: string;
  labBatch?: string | null;
}

export interface MissedClassGroup<T extends MissedPeriodLike = MissedPeriodLike> {
  date: string;
  assignmentId: string;
  /** Period numbers in ascending order; length > 1 when a lab's consecutive periods are grouped. */
  periodNumbers: number[];
  periods: T[];
  startTime: string;
  endTime: string;
  subjectName: string;
  sectionId: string;
  sectionName: string;
  department: string;
  year: number;
  labBatch: string | null;
  draft: boolean;
  blocked?: string;
}

/**
 * Groups consecutive lab periods on the same date/assignment/section/batch (and same blocked state) into one
 * MissedClassGroup so a 3-period lab is late-marked all at once rather than period-by-period. Theory periods stay
 * individual unless 3+ consecutive periods share the exact same class.
 */
export function groupMissedPeriods<T extends MissedPeriodLike>(periods: readonly T[]): MissedClassGroup<T>[] {
  if (periods.length === 0) return [];
  // Deduplicate identical period entries (e.g. overlapping timetable/substitute slots for the same assignment+period+batch),
  // keeping an unblocked or draft-bearing entry if one exists.
  const seen = new Map<string, T>();
  for (const p of periods) {
    const k = `${p.date}|${p.assignmentId}|${p.periodNumber}|${p.labBatch ?? ""}`;
    const prev = seen.get(k);
    if (!prev || (prev.blocked && !p.blocked) || (!prev.draft && p.draft)) {
      seen.set(k, p);
    }
  }
  const uniquePeriods = Array.from(seen.values());
  const dateOrder = new Map<string, number>();
  for (const p of uniquePeriods) {
    if (!dateOrder.has(p.date)) dateOrder.set(p.date, dateOrder.size);
  }
  const sorted = [...uniquePeriods].sort(
    (a, b) =>
      (dateOrder.get(a.date)! - dateOrder.get(b.date)!)
      || a.periodNumber - b.periodNumber
      || a.startTime.localeCompare(b.startTime),
  );

  const runs: T[][] = [];
  for (const p of sorted) {
    const match = runs.find((run) => {
      const last = run[run.length - 1];
      return last.date === p.date
        && last.assignmentId === p.assignmentId
        && last.sectionId === p.sectionId
        && (last.labBatch ?? null) === (p.labBatch ?? null)
        && (last.blocked ?? "") === (p.blocked ?? "")
        && p.periodNumber === last.periodNumber + 1
        // A Lunch or Short Break between two periods keeps them two classes.
        && periodsTouch(last.endTime, p.startTime);
    });
    if (match) match.push(p);
    else runs.push([p]);
  }

  const toGroup = (items: T[]): MissedClassGroup<T> => ({
    date: items[0].date,
    assignmentId: items[0].assignmentId,
    periodNumbers: items.map((x) => x.periodNumber),
    periods: items,
    startTime: items[0].startTime,
    endTime: items[items.length - 1].endTime,
    subjectName: items[0].subjectName,
    sectionId: items[0].sectionId,
    sectionName: items[0].sectionName ?? "",
    department: items[0].department,
    year: items[0].year,
    labBatch: items[0].labBatch ?? null,
    draft: items.some((x) => x.draft),
    ...(items[0].blocked ? { blocked: items[0].blocked } : {}),
  });

  const out: MissedClassGroup<T>[] = [];
  for (const run of runs) {
    const isLabRun = run.length > 1 && (run[0].subjectType === "PRACTICAL" || !!run[0].labBatch || run.length >= 3);
    if (isLabRun) {
      out.push(toGroup(run));
    } else {
      for (const item of run) out.push(toGroup([item]));
    }
  }
  return out;
}
