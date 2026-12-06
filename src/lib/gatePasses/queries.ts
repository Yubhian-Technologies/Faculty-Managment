import { istDateKey } from "@/lib/attendance/istTime";
import { GatePassError } from "./errors";
import type { ApproverDirectory, GatePassReader } from "./ports";
import { capacityOf, isExpired, isValidNow } from "./rules";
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

export const listMine = async (reader: GatePassReader, user: ActingUser): Promise<GatePass[]> =>
  newestFirst(await reader.listByStudent(user.collegeId, user.uid));

/** PENDING passes this login can decide: as HOD (their departments) and as class in-charge / mentor. */
export async function listInbox(deps: { store: GatePassReader; directory: ApproverDirectory }, user: ActingUser, now: Date): Promise<GatePass[]> {
  const departments = user.roles.includes("HOD") ? await deps.directory.editableDepartments(user.collegeId, user.uid) : [];
  const [asHod, asApprover] = await Promise.all([
    departments.length ? deps.store.pendingByDepartments(user.collegeId, departments) : Promise.resolve([]),
    deps.store.pendingByApprover(user.collegeId, user.uid),
  ]);
  const seen = new Set<string>();
  const open = [...asHod, ...asApprover].filter((p) => p.studentUid !== user.uid && !isExpired(p, now) && !seen.has(p.id) && !!seen.add(p.id));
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
  if (pass.studentUid !== user.uid && !capacityOf(pass, { uid: user.uid, headsDepartment: heads })) throw notFound();
  return pass;
}
