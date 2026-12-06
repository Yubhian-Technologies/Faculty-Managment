import { istDateKey } from "@/lib/attendance/istTime";
import { withLiveApprovers } from "./approvers";
import { GatePassError } from "./errors";
import type { ApproverDirectory, GatePassReader } from "./ports";
import { capacityOf, checkEligibility, isExpired, isValidNow } from "./rules";
import type { ActingUser, GatePass, GatePassView } from "./types";

// Read use-cases. They depend on the read half of the store only.

const LIMIT = 200;
const RECENT_DAYS = 7;
const notFound = () => new GatePassError("NOT_FOUND", "Gate pass not found. It may have been deleted.");
const newestFirst = (list: GatePass[]) => list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, LIMIT);

/** What a browser gets: validity worked out here, and the approver ids left out. */
export function toView(pass: GatePass, now: Date): GatePassView {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- these three are internal and are dropped on purpose
  const { approverUids, inchargeUid, mentorUid, ...rest } = pass;
  return { ...rest, isValidNow: isValidNow(pass, now), isExpired: isExpired(pass, now), serverTime: now.toISOString() };
}

/** Can this login raise a gate pass? Only a Day Scholar can - a hosteller (or anyone who isn't a Regular student) can't. */
export async function canRaisePass(directory: ApproverDirectory, user: ActingUser): Promise<boolean> {
  if (!user.roles.includes("STUDENT")) return false;
  const student = await directory.studentByUid(user.collegeId, user.uid);
  if (!student) return false;
  try { checkEligibility(student); return true; } catch { return false; }
}

export const listMine = async (reader: GatePassReader, user: ActingUser): Promise<GatePass[]> =>
  newestFirst(await reader.listByStudent(user.collegeId, user.uid));

/** PENDING passes this login can decide: as HOD (their departments) and as class in-charge / mentor. */
export async function listInbox(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> {
  const departments = user.roles.includes("HOD") ? await deps.directory.editableDepartments(user.collegeId, user.uid) : [];
  const [asHod, asApprover] = await Promise.all([
    departments.length ? deps.store.pendingByDepartments(user.collegeId, departments) : Promise.resolve([]),
    deps.store.pendingByApprover(user.collegeId, user.uid),
  ]);
  // The stored approvers may be out of date (a mentor or in-charge changed since): keep only those this login still is.
  const hodIds = new Set(asHod.map((p) => p.id));
  const stillMine = await Promise.all(asApprover.map(async (p) =>
    hodIds.has(p.id) || !!capacityOf(await withLiveApprovers(deps.directory, user.collegeId, p), { uid: user.uid, headsDepartment: false })));
  const seen = new Set<string>();
  const open = [...asHod, ...asApprover.filter((_, i) => stillMine[i])].filter((p) => p.studentUid !== user.uid && !isExpired(p, now) && !seen.has(p.id) && !!seen.add(p.id));
  return newestFirst(open);
}

/** Every status, today and the last 7 days, for the departments this HOD manages. */
export async function listForDepartment(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> {
  if (!user.roles.includes("HOD")) throw new GatePassError("FORBIDDEN", "You can't view this.");
  const departments = await deps.directory.editableDepartments(user.collegeId, user.uid);
  if (departments.length === 0) return [];
  const dates = Array.from({ length: RECENT_DAYS + 1 }, (_, i) => istDateKey(new Date(now.getTime() - i * 86_400_000)));
  return newestFirst(await deps.store.listByDepartments(user.collegeId, departments, dates));
}

/** One pass, for its student, its approvers, or the HOD of its department - anyone else gets the same 404 as a missing id. */
export async function getPass(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, id: string): Promise<GatePass> {
  const pass = await deps.store.get(user.collegeId, id);
  if (!pass) throw notFound();
  const heads = user.roles.includes("HOD") && (await deps.directory.heads(user.collegeId, user.uid, pass.department));
  const live = await withLiveApprovers(deps.directory, user.collegeId, pass);
  if (pass.studentUid !== user.uid && !capacityOf(live, { uid: user.uid, headsDepartment: heads })) throw notFound();
  return pass;
}
