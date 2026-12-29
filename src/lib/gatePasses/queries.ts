import { istDateKey } from "@/lib/attendance/istTime";
import { permittedOf, withLiveApprovers } from "./approvers";
import { GatePassError } from "./errors";
import type { ApproverDirectory, GatePassReader } from "./ports";
import {
  blocksNewPass, canWithdraw, capacityOf, checkEligibility, holdsDayLock, isExpired, isValidNow, lockedPeriodsAfter, minutesOf, monthDatesUpTo, nowMinutes,
} from "./rules";
import type { ActingUser, GatePass, GatePassBlocker, GatePassPeriodChoice, GatePassView } from "./types";

// Read use-cases. They depend on the read half of the store only.

const LIMIT = 200;
const RECENT_DAYS = 7;
const notFound = () => new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
const newestFirst = (list: GatePass[]) => list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, LIMIT);

/** What a browser gets: validity worked out here, and the approver ids left out. */
export function toView(pass: GatePass, now: Date): GatePassView {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- these three are internal and are dropped on purpose
  const { approverUids, inchargeUid, mentorUid, ...rest } = pass;
  return {
    ...rest, isValidNow: isValidNow(pass, now), isExpired: isExpired(pass, now), canWithdraw: canWithdraw(pass, now),
    lockedIfEnded: lockedPeriodsAfter(pass, "CANCEL", now) ?? [], serverTime: now.toISOString(),
  };
}

/** Can this login raise a gate pass? Only a Day Scholar can - a hosteller (or anyone who isn't a Regular student) can't. */
export const canRaisePass = async (directory: ApproverDirectory, user: ActingUser): Promise<boolean> => (await eligibility(directory, user)).eligible;

/** The same, with why not (shown to a student who opens the page anyway). */
export async function eligibility(directory: ApproverDirectory, user: ActingUser): Promise<{ eligible: boolean; reason?: string }> {
  if (!user.roles.includes("STUDENT")) return { eligible: false };
  const student = await directory.studentByUid(user.collegeId, user.uid);
  if (!student) return { eligible: false, reason: "Your login isn't linked to a student record yet. Contact your College Office." };
  try { checkEligibility(student); return { eligible: true }; } catch (err) { return { eligible: false, ...(err instanceof GatePassError ? { reason: err.message } : {}) }; }
}

export const listMine = async (reader: GatePassReader, user: ActingUser): Promise<GatePass[]> =>
  newestFirst(await reader.listByStudent(user.collegeId, user.uid));

/** Today's PENDING passes this login can decide: as HOD (their departments) and as class in-charge / mentor. */
export const listInbox = async (deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> =>
  (await listAsApprover(deps, user, now, "PENDING")).filter((p) => !isExpired(p, now));

/** Today's APPROVED passes this login may revoke (whoever approved them), the ones already over included. */
export const listApprovedToday = (deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> =>
  listAsApprover(deps, user, now, "APPROVED");

async function listAsApprover(
  deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date, status: "PENDING" | "APPROVED"
): Promise<GatePass[]> {
  const today = istDateKey(now);
  const ofDepartments = async (names: string[]) => status === "PENDING"
    ? deps.store.pendingByDepartments(user.collegeId, names, today)
    : (await deps.store.listByDepartments(user.collegeId, names, [today])).filter((p) => p.status === status);
  const departments = user.roles.includes("HOD") ? await deps.directory.editableDepartments(user.collegeId, user.uid) : [];
  const [inDepartments, asApprover] = await Promise.all([
    departments.length ? ofDepartments(departments) : Promise.resolve([]),
    deps.store.listByApprover(user.collegeId, user.uid, today, status),
  ]);
  const asHod = await ownYears(deps.directory, user, inDepartments);
  // The stored approvers may be out of date (a mentor or in-charge changed since): keep only those this login still is.
  const hodIds = new Set(asHod.map((p) => p.id));
  const stillMine = await Promise.all(asApprover.map(async (p) =>
    hodIds.has(p.id) || !!capacityOf(await withLiveApprovers(deps.directory, user.collegeId, p), { uid: user.uid, headsDepartment: false })));
  const seen = new Set<string>();
  const open = [...asHod, ...asApprover.filter((_, i) => stillMine[i])].filter((p) => p.studentUid !== user.uid && !seen.has(p.id) && !!seen.add(p.id));
  return newestFirst(open);
}

/** Every status, today and the last 7 days, for the departments this HOD manages. */
export async function listForDepartment(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> {
  if (!user.roles.includes("HOD")) throw new GatePassError("FORBIDDEN", "You can't view this.");
  const departments = await deps.directory.editableDepartments(user.collegeId, user.uid);
  if (departments.length === 0) return [];
  const dates = Array.from({ length: RECENT_DAYS + 1 }, (_, i) => istDateKey(new Date(now.getTime() - i * 86_400_000)));
  return newestFirst(await ownYears(deps.directory, user, await deps.store.listByDepartments(user.collegeId, departments, dates)));
}

/** A department's passes, less the years another HOD owns (a shared first year). */
async function ownYears(directory: ApproverDirectory, user: ActingUser, passes: GatePass[]): Promise<GatePass[]> {
  const keep = await Promise.all(passes.map((p) => directory.heads(user.collegeId, user.uid, p.department, p.year)));
  return passes.filter((_, i) => keep[i]);
}

/** One pass, for its student, its approvers, or the HOD of its department - anyone else gets the same 404 as a missing id. */
export async function getPass(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, id: string): Promise<GatePass> {
  const pass = await deps.store.get(user.collegeId, id);
  if (!pass) throw notFound();
  // Their own pass, re-checked every 30 seconds while it is on screen: no need to look up who may decide it.
  if (pass.studentUid === user.uid) return pass;
  const live = await withLiveApprovers(deps.directory, user.collegeId, pass);
  const heads = user.roles.includes("HOD") && (await deps.directory.heads(user.collegeId, user.uid, live.department, live.year));
  if (!capacityOf(live, { uid: user.uid, headsDepartment: heads })) throw notFound();
  return pass;
}

/**
 * An open pass of today with the permission-covered periods as they are NOW (a permission can be approved or revoked after
 * the pass was). A finished pass keeps what it was approved with.
 */
export async function withPermissionCover(directory: ApproverDirectory, pass: GatePass, now: Date): Promise<GatePass> {
  if (!holdsDayLock(pass.status) || pass.passDate !== istDateKey(now)) return pass;
  return { ...pass, permissionPeriods: await permittedOf(directory, pass.collegeId, pass) };
}

/** The student's other passes of the same month, for someone deciding this one. Whoever may open the pass may see them. */
export async function monthHistory(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, id: string): Promise<GatePass[]> {
  const pass = await getPass(deps, user, id);
  const passes = await deps.store.listByStudentOn(user.collegeId, pass.studentUid, monthDatesUpTo(pass.passDate));
  return newestFirst(passes.filter((p) => p.id !== pass.id));
}

export interface RequestState { blocker: GatePassBlocker | null; periods: GatePassPeriodChoice[] }

/**
 * Whether this student can raise a pass RIGHT NOW, and if so which of today's periods they may pick (every period of
 * their class, each flagged when it has already started). Worked out first so the page can say why instead of showing a
 * form that will be refused; the server still re-checks on every request. The cheap, per-student checks run first, so a
 * student who already has a pass costs no section / timing / approver reads.
 */
export async function requestState(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<RequestState> {
  const blocked = (blocker: GatePassBlocker): RequestState => ({ blocker, periods: [] });
  const student = await deps.directory.studentByUid(user.collegeId, user.uid);
  if (!student) return blocked({ code: "NOT_LINKED", title: "Your Login Isn't Linked Yet", message: "Your login isn't linked to a student record yet. Contact your College Office." });
  const today = istDateKey(now);
  if (!(await deps.directory.isClassDay(user.collegeId, today, student))) {
    return blocked({ code: "NO_CLASS_DAY", title: "No Classes Today", message: "Today is a holiday or a non-class day for your class, so there is nothing to leave. Gate passes can be raised on class days only." });
  }
  const open = await deps.store.slotHolder(user.collegeId, student.id, today);
  if (open && blocksNewPass(open, now)) {
    return blocked({ code: "ALREADY_REQUESTED", title: "You Already Have a Pass Today", message: open.status === "PENDING" ? "Your request is waiting for approval. Cancel it first if you want to raise a new one." : "Your gate pass for today is approved. Cancel it first if you want to raise a new one.", passId: open.id });
  }
  const owner = await deps.directory.ownerOfSection(user.collegeId, student);
  const timings = await deps.directory.periodTimings(user.collegeId, owner.courseId, student.year);
  if (!timings?.length) {
    return blocked({ code: "NO_TIMING", title: "Class Timings Not Set", message: "The College Office has not set the period timings for your class yet, so a gate pass can't be raised. Contact your College Office." });
  }
  const at = nowMinutes(now);
  const periods = timings.map((t): GatePassPeriodChoice => ({ ...t, started: minutesOf(t.startTime) <= at }));
  if (periods.every((p) => p.started)) {
    return blocked({ code: "AFTER_HOURS", title: "No Periods Left Today", message: "Every period of today has already started, so there is nothing left to take a gate pass for." });
  }
  const others = (uid?: string) => !!uid && uid !== user.uid;
  const hods = (await deps.directory.hodUidsOf(user.collegeId, owner.department, student.year, owner.courseId)).filter((u) => u !== user.uid);
  if (!others(owner.inchargeUid) && !others(student.mentorUid) && hods.length === 0) {
    return blocked({ code: "NO_APPROVER", title: "No Approver Available", message: "No HOD, class in-charge or counsellor is available to approve a pass for your class. Contact your College Office." });
  }
  const permitted = new Set(await permittedOf(deps.directory, user.collegeId, { passDate: today, studentId: student.id, periods }));
  return { blocker: null, periods: periods.map((p) => (permitted.has(p.period) ? { ...p, permitted: true } : p)) };
}

/** The blocker alone (the same checks createPass makes). */
export async function requestBlocker(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePassBlocker | null> {
  return (await requestState(deps, user, now)).blocker;
}
