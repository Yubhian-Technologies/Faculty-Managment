import { withStudent } from "./approvers";
import type { ApproverDirectory } from "./ports";
import { closeReasonOf, holdsDayLock, isExpired, isInUse, retimed } from "./rules";
import type { GatePass } from "./types";
import { istDateKey } from "@/lib/attendance/istTime";

// What an open pass should look like NOW. A pass copies the student's section, approvers and period times when it is
// raised; any of them, the student's eligibility, or the day itself can change afterwards. Reads only - service.ts saves.

export interface UpToDate {
  /** The pass with today's section, approvers and times. The same object when it is not open, or nothing could be read. */
  pass: GatePass;
  /** Set when the pass can no longer stand: why, in words the student and approver can read. */
  closeReason?: string;
  /** What changed, for the pass's history ([] = nothing worth recording). */
  changes: string[];
  studentFound: boolean;
}

/**
 * A pass already in use (its leaving time has come) is never closed or re-timed: the student may already be outside, and
 * the periods they missed stay as they are. Its section and approvers are still kept current, so the right people see it.
 */
export async function upToDate(directory: ApproverDirectory, pass: GatePass, now: Date): Promise<UpToDate> {
  const same = { pass, changes: [], studentFound: true };
  if (!holdsDayLock(pass.status) || pass.passDate !== istDateKey(now) || (pass.status === "APPROVED" && isExpired(pass, now))) return same;
  const student = await directory.studentByUid(pass.collegeId, pass.studentUid);
  if (!student) return { ...same, studentFound: false };
  const owner = await directory.ownerOfSection(pass.collegeId, student);
  const moved = withStudent(pass, student, owner);
  const changes = moved.section !== pass.section || moved.department !== pass.department || moved.year !== pass.year
    ? [`Moved from ${pass.department}, Year ${pass.year}, Section ${pass.section} to ${moved.department}, Year ${moved.year}, Section ${moved.section}`] : [];
  if (isInUse(pass, now)) return { pass: moved, changes, studentFound: true };

  const notAllowed = closeReasonOf(student);
  if (notAllowed) return { pass: moved, closeReason: notAllowed, changes, studentFound: true };
  if (!(await directory.isClassDay(pass.collegeId, pass.passDate, student))) {
    return { pass: moved, closeReason: "There are no classes for this class today.", changes, studentFound: true };
  }
  if (!pass.periods?.length) return { pass: moved, changes, studentFound: true }; // an older, time-only pass
  const timings = await directory.periodTimings(pass.collegeId, owner.courseId, student.year, { fresh: true });
  if (!timings?.length) return { pass: moved, changes, studentFound: true }; // nothing to compare with: keep its times
  const periods = retimed(pass.periods, timings);
  if (!periods) return { pass: moved, closeReason: "The class timings changed and no longer have all the periods of this pass.", changes, studentFound: true };
  const fromTime = periods[0].startTime, toTime = periods[periods.length - 1].endTime;
  if (periods.some((p, i) => p.startTime !== pass.periods![i].startTime || p.endTime !== pass.periods![i].endTime)) {
    changes.push(`Times changed from ${pass.fromTime} - ${pass.toTime} to ${fromTime} - ${toTime}`);
  }
  return { pass: { ...moved, periods, fromTime, toTime }, changes, studentFound: true };
}

/** The same directory, remembering the answers many passes share (a class's section, timing and class day) for ONE run. */
export function rememberingDirectory(directory: ApproverDirectory): ApproverDirectory {
  const kept = new Map<string, Promise<unknown>>();
  const once = <T>(key: unknown[], read: () => Promise<T>): Promise<T> => {
    const k = JSON.stringify(key);
    if (!kept.has(k)) kept.set(k, read());
    return kept.get(k) as Promise<T>;
  };
  return {
    studentByUid: (c, uid) => directory.studentByUid(c, uid),
    ownerOfSection: (c, s) => once(["owner", c, s.department, s.secondaryDepartment, s.year, s.section, s.courseId], () => directory.ownerOfSection(c, s)),
    hodUidsOf: (c, d, y, course) => once(["hods", c, d, y, course], () => directory.hodUidsOf(c, d, y, course)),
    heads: (c, uid, d, y) => directory.heads(c, uid, d, y),
    editableDepartments: (c, uid) => directory.editableDepartments(c, uid),
    isClassDay: (c, date, s) => once(["day", c, date, s.department, s.secondaryDepartment, s.year], () => directory.isClassDay(c, date, s)),
    periodTimings: (c, course, y, o) => once(["timing", c, course, y], () => directory.periodTimings(c, course, y, o)),
    permittedPeriods: (c, d, s, p) => directory.permittedPeriods(c, d, s, p),
  };
}
