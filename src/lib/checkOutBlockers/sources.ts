import type { Firestore } from "firebase-admin/firestore";
import { awaitsDecision, inboxKeys, listInboxPage } from "@/lib/studentPermissions/queries";
import { oversees } from "@/lib/studentPermissions/roles";
import { searchAny } from "@/lib/studentPermissions/paging";
import { store as permissionStore } from "@/lib/studentPermissions/wiring";
import { byAltPendingKeys, byPendingKeys, spec } from "@/lib/studentPermissions/specs";
import type { PermissionRequest } from "@/lib/studentPermissions/types";
import { listInbox as gatePassInbox } from "@/lib/gatePasses/queries";
import { depsOf as gatePassDeps } from "@/lib/gatePasses/wiring";
import { listInbox as certificateInbox } from "@/lib/certifications/service";
import { listInbox as eventInbox } from "@/lib/eventRequests/service";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { isExpiredPending } from "@/lib/leave/expiry";
import { waitingStages } from "@/lib/leave/approvalRouting";
import { markPostLocked } from "@/lib/leave/postRouting";
import type { ApproverPost } from "@/types/leave";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { PENDING_PERMISSION_STATUSES } from "@/types/permission";
import { MAX_COUNT, type BlockerType } from "./rules";

// What is waiting for ONE person's own decision, per kind of request. Each source reuses the module's own inbox
// (the list the person sees on their approvals page), so the number that blocks check-out is the number they can act
// on - the routing rules (year owners, seats, delegates, unit heads) are never re-written here. Where an inbox shows
// MORE than the person's own step (the Principal / Vice Principal inbox of Student Permissions lists every request
// of the college), only the requests waiting at their own step count.
//
// Principal and Vice Principal: a request is one record with one status, so the moment either decides it, it leaves
// both lists. Where a request is routed to both (leave approvers, the Principal step of an event), both are blocked
// until one of them decides. Never counted: a person's own requests.

export interface SourceContext {
  collegeId: string;
  uid: string;
  name: string;
  /** The login's primary role (the "Working as" one). */
  role: string;
  /** Primary role + seats. */
  roles: readonly string[];
}

export interface Waiting { count: number; capped: boolean }
type Source = (db: Firestore, ctx: SourceContext) => Promise<Waiting>;

const none: Waiting = { count: 0, capped: false };
const of = (rows: readonly unknown[], more = false): Waiting => ({ count: Math.min(rows.length, MAX_COUNT), capped: more || rows.length > MAX_COUNT });
const actor = (ctx: SourceContext) => ({ uid: ctx.uid, name: ctx.name, collegeId: ctx.collegeId, roles: ctx.roles });
const holdsAny = (ctx: SourceContext, ...roles: string[]) => roles.some((r) => ctx.roles.includes(r));

const studentPermissions: Source = async (db, ctx) => {
  const user = actor(ctx);
  if (!oversees(user.roles)) {
    const page = await listInboxPage(db, user, { limit: MAX_COUNT });
    return of(page.items.filter((r) => r.requesterUid !== ctx.uid), page.nextBefore !== null);
  }
  // Principal / Vice Principal: their own step's key only, not every request the college has pending.
  const keys = (await inboxKeys(db, user)).filter((k) => !k.startsWith("HOD|"));
  if (keys.length === 0) return none;
  const page = await searchAny(permissionStore(db), ctx.collegeId, [spec([byPendingKeys(keys)]), spec([byAltPendingKeys(keys)])], { limit: MAX_COUNT });
  return of(page.items.filter((r) => r.requesterUid !== ctx.uid && awaitsDecision(r as PermissionRequest)), page.nextBefore !== null);
};

const gatePasses: Source = async (db, ctx) => {
  const rows = await gatePassInbox(gatePassDeps(db), actor(ctx), new Date());
  return of(rows.filter((p) => p.studentUid !== ctx.uid));
};

const certificates: Source = async (db, ctx) => {
  // Never onBehalfAll: the College Admin's "act for anyone" view is not their own step.
  const rows = await certificateInbox(db, { uid: ctx.uid, name: ctx.name, collegeId: ctx.collegeId, role: ctx.role, heldRoles: [...ctx.roles] });
  return of(rows);
};

const events: Source = async (db, ctx) => {
  if (!holdsAny(ctx, "HOD", "PRINCIPAL", "VICE_PRINCIPAL")) return none;
  const rows = await eventInbox(db, actor(ctx), { limit: MAX_COUNT });
  return of(rows.filter((r) => r.requesterUid !== ctx.uid), rows.length >= MAX_COUNT);
};

/** Leave and short permissions share one rule: which step a request waits at, and whether that step is this person's. */
type Row = { uid?: string; status: string; department?: string; unitRoute?: unknown } & Record<string, unknown>;
async function ownStepOf(db: Firestore, ctx: SourceContext, rows: Row[]): Promise<Waiting> {
  const hod = ctx.roles.includes("HOD");
  const departments = hod ? await resolveHodDepartments(db, ctx.collegeId, ctx.uid) : [];
  const mine = rows.filter((r) => {
    if (r.uid === ctx.uid) return false;
    const stages = waitingStages(r as unknown as Parameters<typeof waitingStages>[0]);
    if (hod && stages.includes("HOD") && !r.unitRoute && !!r.department && departments.includes(r.department)) return true;
    if (ctx.roles.includes("PRINCIPAL") && stages.includes("PRINCIPAL")) return true;
    return ctx.roles.includes("VICE_PRINCIPAL") && stages.includes("VICE_PRINCIPAL");
  });
  return of(mine);
}

const leave: Source = async (db, ctx) => {
  if (!holdsAny(ctx, "HOD", "PRINCIPAL", "VICE_PRINCIPAL")) return none;
  const snap = await REQUESTS_COL(ctx.collegeId, db).where("status", "in", ["PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL"]).get();
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as Row)
    .filter((r) => !isExpiredPending(r as unknown as Parameters<typeof isExpiredPending>[0]));
  // Waiting on a post this person does not hold: not their step.
  const open = (await markPostLocked(db, ctx.collegeId, rows as (Row & { approverPost?: ApproverPost })[], ctx.uid)).filter((r) => !r.postLocked);
  return ownStepOf(db, ctx, open);
};

const permissions: Source = async (db, ctx) => {
  if (!holdsAny(ctx, "HOD", "PRINCIPAL", "VICE_PRINCIPAL")) return none;
  const snap = await db.collection("colleges").doc(ctx.collegeId).collection("permissionRequests").where("status", "in", PENDING_PERMISSION_STATUSES).get();
  return ownStepOf(db, ctx, snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as Row));
};

export const SOURCES: Record<BlockerType, Source> = {
  STUDENT_PERMISSIONS: studentPermissions,
  GATE_PASSES: gatePasses,
  CERTIFICATES: certificates,
  EVENTS: events,
  LEAVE: leave,
  PERMISSIONS: permissions,
};
