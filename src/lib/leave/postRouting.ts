import type { Firestore } from "firebase-admin/firestore";
import { decidingOfficeUnits } from "@/lib/officeUnits/server";
import { leadershipPostTitle } from "@/lib/roles/seatRoles";
import type { ApproverPost, LeaveForwardTarget } from "@/types/leave";
import type { RoleSeat } from "@/types/roleSeats";

// Leave approval by post (Settings > Leave Approval Routing > By Post). A rule says whose leave goes where:
//   requester  "seat:<id>" (a Principal / Vice Principal level post) | "role:<ROLE>" | "unit:<name>" (that office
//              unit's head) | "unitHead" (any office unit head)
//   approver   "seat:<id>" (only its holder decides) | "AUTO" (approved on submission)
//              "<forwarder>>seat:<id>" = two steps: the forwarder passes it on (or rejects it), then the approver decides.
//              forwarder "HOD" (the person's HOD / unit head) | "seat:<id>"
// No rule for a person = the college's role routing, unchanged. Leave only: permissions and events never read this.

export type LeavePostRouting = Record<string, string>;

export const AUTO_APPROVAL = "AUTO";
export const UNIT_HEAD_KEY = "unitHead";
const MAX_RULES = 100;

/** Requester roles that are nobody's "post": their leave follows the role routing (and office / functional units). */
export const NOT_POST_ROLES = ["SPECIAL_FACULTY", "PRINCIPAL", "RND_COORDINATOR", "DEPARTMENT_OFFICE"];

/** Plain staff: a rule may name them, but it ranks below any post they hold, and their leave is never approved automatically. */
export const PLAIN_ROLES = ["PANEL_MEMBER", "COLLEGE_STAFF"];

export const HOD_FORWARDER = "HOD";

/** "HOD>seat:x" -> { forwarder: "HOD", approver: "seat:x" }; a one-step rule has no forwarder. */
export function splitRule(rule: string): { forwarder: string | null; approver: string } {
  const at = rule.indexOf(">");
  return at < 0 ? { forwarder: null, approver: rule } : { forwarder: rule.slice(0, at), approver: rule.slice(at + 1) };
}

export const joinRule = (forwarder: string | null, approver: string) => (forwarder ? `${forwarder}>${approver}` : approver);

/** Whose leave "their HOD / unit head" can forward: a role below the HOD. */
export const canForwardByHod = (requester: string) =>
  requester.startsWith("role:") && !["role:HOD", "role:VICE_PRINCIPAL"].includes(requester);

/** Seats that can be chosen as an approver: their holders already have the leave approval screen. */
export const APPROVER_SEAT_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL"];

const REQUESTER_KEY = /^(seat:[\w-]+|role:[A-Z_]+|unit:[^/]{1,60}|unitHead)$/;
const APPROVER_KEY = /^(((seat:[\w-]+|HOD)>)?seat:[\w-]+|AUTO)$/;

export function sanitizeLeavePostRouting(input: unknown): { ok: true; routing: LeavePostRouting } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Select who approves each post's leave." };
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_RULES) return { ok: false, error: `At most ${MAX_RULES} rules.` };
  const routing: LeavePostRouting = {};
  for (const [requester, approver] of entries) {
    if (!REQUESTER_KEY.test(requester) || NOT_POST_ROLES.includes(requester.replace("role:", ""))) return { ok: false, error: "Select whose leave the rule is for." };
    if (typeof approver !== "string" || !APPROVER_KEY.test(approver)) return { ok: false, error: "Select an approver." };
    const { forwarder, approver: final } = splitRule(approver);
    if (final === AUTO_APPROVAL && PLAIN_ROLES.includes(requester.replace("role:", ""))) return { ok: false, error: "Select an approver." };
    if (forwarder === requester) return { ok: false, error: "A post cannot forward its own leave. Select another post." };
    if (forwarder === final) return { ok: false, error: "Select a different post to forward the leave, or No Forwarding." };
    if (forwarder === HOD_FORWARDER && !canForwardByHod(requester)) return { ok: false, error: "This leave cannot be forwarded by an HOD. Select a post." };
    if (final === requester) return { ok: false, error: "A post cannot approve its own leave. Select Approved Automatically instead." };
    routing[requester] = approver;
  }
  return { ok: true, routing };
}

export interface Identity { key: string; rank: number }

/** The rule that applies: only the person's most senior posts are looked at, so a junior post never overrides. */
export function pickPostRule(identities: readonly Identity[], routing: LeavePostRouting): string | null {
  if (identities.length === 0) return null;
  const top = Math.min(...identities.map((i) => i.rank));
  const found = identities.filter((i) => i.rank === top).find((i) => routing[i.key]);
  return found ? routing[found.key] : null;
}

/** Rank 0 VC / Pro VC / Registrar, 1 Principal, 2 Vice Principal, 3 HODs, Deans, unit heads and other heads, 4 plain staff. */
export function identitiesOf(seats: readonly Pick<RoleSeat, "id" | "role" | "label">[], heldRoles: readonly string[], headedUnits: readonly string[]): Identity[] {
  const out: Identity[] = [];
  for (const s of seats) {
    if (!APPROVER_SEAT_ROLES.includes(s.role)) continue;
    out.push({ key: `seat:${s.id}`, rank: leadershipPostTitle(s.label) ? 0 : s.role === "PRINCIPAL" ? 1 : 2 });
  }
  for (const r of heldRoles) {
    // A Principal is never treated as plain faculty (no rule can name the role itself).
    if (r === "PRINCIPAL") out.push({ key: "role:PRINCIPAL", rank: 1 });
    if (NOT_POST_ROLES.includes(r)) continue;
    out.push({ key: `role:${r}`, rank: r === "VICE_PRINCIPAL" ? 2 : PLAIN_ROLES.includes(r) ? 4 : 3 });
  }
  for (const unit of headedUnits) out.push({ key: `unit:${unit}`, rank: 3 });
  if (headedUnits.length) out.push({ key: UNIT_HEAD_KEY, rank: 3 });
  return out;
}

const seatsOf = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("roleSeats");

/** The post a chosen approver stands for now, or null when it is gone, switched off or vacant. */
export async function postHolder(db: Firestore, collegeId: string, seatId: string): Promise<{ uid: string; title: string; role: string } | null> {
  const s = (await seatsOf(db, collegeId).doc(seatId).get()).data() as RoleSeat | undefined;
  if (!s || s.isActive === false || !s.holderUid) return null;
  return { uid: s.holderUid, title: s.label, role: s.role };
}

export type PostTarget =
  | { kind: "POST"; approverPost: ApproverPost; stage: "PRINCIPAL" | "VICE_PRINCIPAL" }
  /** Two steps: `by` passes it on, then `to` decides. `approverUid` is the approver's holder now (null = vacant). */
  | { kind: "FORWARD"; by: "HOD" | { approverPost: ApproverPost; stage: "PRINCIPAL" | "VICE_PRINCIPAL" }; to: LeaveForwardTarget; approverUid: string | null }
  | { kind: "AUTO"; title: string }
  /** The chosen post is vacant: the Principal decides. */
  | { kind: "VACANT" };

/** Where this person's leave goes by post, or null = the role routing. */
export async function resolvePostTarget(db: Firestore, collegeId: string, uid: string, heldRoles: readonly string[], routing: LeavePostRouting | undefined): Promise<PostTarget | null> {
  if (!routing || Object.keys(routing).length === 0) return null;
  const snap = await seatsOf(db, collegeId).where("holderUid", "==", uid).get();
  const seats = snap.docs.map((d) => ({ ...(d.data() as RoleSeat), id: d.id })).filter((s) => s.isActive !== false);
  const headed = Object.keys(routing).some((k) => k === UNIT_HEAD_KEY || k.startsWith("unit:"))
    // Their own posts only: covering for a unit head must not change where their own leave goes.
    ? (await decidingOfficeUnits(db, collegeId, uid, { own: true })).headed
    : [];
  const rule = pickPostRule(identitiesOf(seats, heldRoles, headed), routing);
  if (!rule) return null;
  if (rule === AUTO_APPROVAL) return { kind: "AUTO", title: seats.find((s) => routing[`seat:${s.id}`] === AUTO_APPROVAL)?.label ?? "Approved by Post" };
  const { forwarder, approver } = splitRule(rule);
  const seatId = approver.slice("seat:".length);
  const holder = await postHolder(db, collegeId, seatId);
  // Nobody decides their own: the role routing applies.
  if (holder?.uid === uid) return null;
  const final: PostTarget = holder ? { kind: "POST", approverPost: { seatId, title: holder.title }, stage: stageOf(holder.role) } : { kind: "VACANT" };
  if (!forwarder) return final;
  const to: LeaveForwardTarget = final.kind === "POST"
    ? { stage: final.stage, title: final.approverPost.title, approverPost: final.approverPost }
    : { stage: "PRINCIPAL", title: "Principal" };
  const approverUid = holder?.uid ?? null;
  if (forwarder === HOD_FORWARDER) return { kind: "FORWARD", by: "HOD", to, approverUid };
  const forwarderSeat = forwarder.slice("seat:".length);
  const first = await postHolder(db, collegeId, forwarderSeat);
  // Vacant, the requester themselves, or the approver too: straight to the approver.
  if (!first || first.uid === uid || first.uid === approverUid) return final;
  return { kind: "FORWARD", by: { approverPost: { seatId: forwarderSeat, title: first.title }, stage: stageOf(first.role) }, to, approverUid };
}

const stageOf = (role: string): "PRINCIPAL" | "VICE_PRINCIPAL" => (role === "VICE_PRINCIPAL" ? "VICE_PRINCIPAL" : "PRINCIPAL");

/** The approval queue: flags the requests waiting on a post this viewer does not hold (one seat read per post). */
export async function markPostLocked<T extends { approverPost?: ApproverPost; hodAction?: unknown }>(db: Firestore, collegeId: string, requests: T[], uid: string): Promise<(T & { postLocked?: boolean })[]> {
  const holders = new Map<string, Promise<{ uid: string } | null>>();
  return Promise.all(requests.map(async (r) => {
    if (!r.approverPost || r.hodAction) return r;
    const id = r.approverPost.seatId;
    if (!holders.has(id)) holders.set(id, postHolder(db, collegeId, id));
    const holder = await holders.get(id)!;
    return holder && holder.uid !== uid ? { ...r, postLocked: true } : r;
  }));
}

/** A waiting request sent to a post: may this login decide it? A vacant post leaves it to whoever its status names. */
export async function lockedToAnotherPost(db: Firestore, collegeId: string, req: { approverPost?: ApproverPost; hodAction?: unknown }, uid: string): Promise<string | null> {
  if (!req.approverPost || req.hodAction) return null;
  const holder = await postHolder(db, collegeId, req.approverPost.seatId);
  return holder && holder.uid !== uid ? `This request is with the ${holder.title}. Only they can decide it.` : null;
}
