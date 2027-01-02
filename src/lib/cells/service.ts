import type { Firestore } from "firebase-admin/firestore";
import { ZodError } from "zod";
import { ApprovalError } from "@/lib/approvals";
import type { ListOptions } from "@/lib/approvals";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { allDepartmentNames, ownDepartmentsOf } from "@/lib/departments/yearOwnership";
import { isOwnUploadUrl } from "@/lib/eventRequests/rules";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { notify } from "@/lib/notify";
import { locationOfCollege } from "@/lib/functionalUnits/server";
import { songsForEvent } from "@/lib/songs/server";
import { cellsCollection } from "./kind";
import { coordinatorId, cellEventInputSchema, eligibleDepartments, eventChainFor, formationInputSchema, FORMATION_CHAIN } from "./rules";
import {
  CELL_EVENT_KIND, CELL_FORMATION_KIND,
  type Cell, type CellActor, type CellCoordinator, type CellEventPayload, type CellEventRequest, type CellFormationPayload, type CellFormationRequest,
} from "./types";
import { ctxOf, eventEngine, formationEngine, store } from "./wiring";

// Application service for cells: the use-cases the API routes call. Routes stay thin (authenticate, parse, call one of these).

const invalid = (message: string) => new ApprovalError("INVALID", message, 400);
const forbidden = (message = "You do not have access to this forum.") => new ApprovalError("FORBIDDEN", message, 403);

function parse<T>(run: () => T): T {
  try { return run(); } catch (err) {
    if (err instanceof ZodError) throw invalid(err.issues[0]?.message ?? "Invalid request");
    throw err;
  }
}

const OFFICE_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL"] as const;
const isPrincipal = (roles: readonly string[]) => OFFICE_ROLES.some((r) => roles.includes(r));
const collegeDoc = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);
const coordinators = (db: Firestore, collegeId: string) => collegeDoc(db, collegeId).collection("cellCoordinators");

// ── forming a cell ───────────────────────────────────────────────────────────

/** A faculty member asks to form a cell: their department's HOD decides first, then the Principal. */
export async function raiseFormation(db: Firestore, user: CellActor, raw: unknown): Promise<CellFormationRequest> {
  const input = parse(() => formationInputSchema.parse(raw));
  const identity = await resolveEmployeeIdentity(db, user.collegeId, user.uid);
  if (!identity?.department) throw invalid("Your department isn't recorded yet. Contact the College Office.");
  const payload: CellFormationPayload = { ...input, facultyName: identity.name || user.name, department: identity.department };
  const req = await formationEngine(db).submit(ctxOf(db, user), {
    collegeId: user.collegeId, scope: identity.department, requester: { uid: user.uid, name: payload.facultyName, type: "FACULTY" }, payload, chain: FORMATION_CHAIN,
  });
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_FORMATION_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: req.id, details: { name: payload.name, department: payload.department } });
  return req;
}

export async function decideFormation(db: Firestore, user: CellActor, id: string, decision: "APPROVE" | "REJECT", remark?: string) {
  const req = await formationEngine(db).decide(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, decision, remark });
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_FORMATION_DECIDED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { name: req.payload.name, status: req.status, ...(remark ? { remark } : {}) } });
  return req;
}

export const cancelFormation = (db: Firestore, user: CellActor, id: string, remark?: string) =>
  formationEngine(db).cancel(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, remark });

async function formationKeys(db: Firestore, user: CellActor): Promise<string[]> {
  const keys: string[] = [];
  if (user.roles.includes("HOD")) for (const d of await ownDepartmentsOf(db, user)) keys.push(`HOD|${d}`);
  if (isPrincipal(user.roles)) keys.push("PRINCIPAL|*");
  return keys;
}

export type RequestView = "mine" | "inbox" | "all";

/** Formation requests: mine, the ones waiting for my decision, or everything I oversee (HOD: own departments; Principal: all). */
export async function listFormations(db: Firestore, user: CellActor, view: RequestView, opts?: ListOptions): Promise<CellFormationRequest[]> {
  if (view === "mine") return store(db).listByRequester<CellFormationPayload>(user.collegeId, CELL_FORMATION_KIND, user.uid, opts);
  if (view === "inbox") return store(db).listByPendingKeys<CellFormationPayload>(user.collegeId, CELL_FORMATION_KIND, await formationKeys(db, user), opts);
  const scopes = isPrincipal(user.roles) ? await allDepartmentNames(db, user.collegeId) : user.roles.includes("HOD") ? await ownDepartmentsOf(db, user) : [];
  return store(db).listByScope<CellFormationPayload>(user.collegeId, CELL_FORMATION_KIND, scopes, opts);
}

// ── cells and their coordinators ─────────────────────────────────────────────

export interface CellView extends Cell {
  /** What the asking login is in this cell. */
  myRole: "HEAD" | "COORDINATOR" | null;
  coordinators: CellCoordinator[];
}

async function allCells(db: Firestore, collegeId: string): Promise<Cell[]> {
  return (await cellsCollection(db, collegeId).get()).docs.map((d) => d.data() as Cell);
}
async function coordinatorsOf(db: Firestore, collegeId: string, cellId: string): Promise<CellCoordinator[]> {
  return (await coordinators(db, collegeId).where("cellId", "==", cellId).get()).docs.map((d) => d.data() as CellCoordinator).filter((c) => c.active);
}

async function getCell(db: Firestore, collegeId: string, cellId: string): Promise<Cell> {
  const cell = (await cellsCollection(db, collegeId).doc(cellId).get()).data() as Cell | undefined;
  if (!cell) throw new ApprovalError("NOT_FOUND", "Forum not found. It may have been deleted.", 404);
  return cell;
}

/** Cells this login can see: the Principal / Vice Principal / HOD see every cell; a faculty member the ones they head or coordinate. */
export async function listCells(db: Firestore, user: CellActor): Promise<CellView[]> {
  const cells = await allCells(db, user.collegeId);
  const all = isPrincipal(user.roles) || user.roles.includes("HOD");
  const mine = (await coordinators(db, user.collegeId).where("uid", "==", user.uid).get()).docs.map((d) => d.data() as CellCoordinator).filter((c) => c.active);
  const out: CellView[] = [];
  for (const cell of cells) {
    const myRole = cell.headUid === user.uid ? "HEAD" : mine.some((c) => c.cellId === cell.id) ? "COORDINATOR" : null;
    if (!all && !myRole) continue;
    out.push({ ...cell, myRole, coordinators: await coordinatorsOf(db, user.collegeId, cell.id) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The faculty of one department, for the Head to pick coordinators from. */
export async function departmentFaculty(db: Firestore, user: CellActor, cellId: string, department: string) {
  const cell = await getCell(db, user.collegeId, cellId);
  if (cell.headUid !== user.uid) throw forbidden("Only the Faculty Head can name coordinators.");
  const snap = await collegeDoc(db, user.collegeId).collection("facultyMembers").where("department", "==", department).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as { userUid?: string; legalName?: string; honorific?: string; status?: string }) }))
    .filter((f) => f.userUid && f.userUid !== cell.headUid && f.status !== "RESIGNED" && f.status !== "RETIRED")
    .map((f) => ({ id: f.id, uid: f.userUid as string, name: facultyDisplayName(f) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The Faculty Head names a department faculty member as a coordinator (one department can have several). */
export async function addCoordinator(db: Firestore, user: CellActor, cellId: string, facultyId: string): Promise<CellCoordinator> {
  const cell = await getCell(db, user.collegeId, cellId);
  if (cell.headUid !== user.uid) throw forbidden("Only the Faculty Head can name coordinators.");
  const doc = await collegeDoc(db, user.collegeId).collection("facultyMembers").doc(facultyId).get();
  const f = doc.data() as { userUid?: string; legalName?: string; honorific?: string; department?: string; status?: string } | undefined;
  if (!f?.userUid || !f.department) throw invalid("This faculty member has no login or department yet. Contact the College Office.");
  if (f.status === "RESIGNED" || f.status === "RETIRED") throw invalid("This faculty member is no longer in service.");
  if (f.userUid === cell.headUid) throw invalid("The Faculty Head cannot also be a coordinator.");
  const row: CellCoordinator = { id: coordinatorId(cellId, facultyId), cellId, facultyId, uid: f.userUid, name: facultyDisplayName(f), department: f.department, active: true, addedAt: new Date().toISOString() };
  await coordinators(db, user.collegeId).doc(row.id).set(row);
  await notify(db, user.collegeId, row.uid, "CELL_COORDINATOR_ADDED", "You are a forum coordinator", `${user.name} named you coordinator of ${cell.name} for ${row.department}.`, "/panel/cells");
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_COORDINATOR_CHANGED", performedBy: user.uid, performedByName: user.name, targetId: cellId, details: { coordinator: row.name, department: row.department, added: true } });
  return row;
}

export async function removeCoordinator(db: Firestore, user: CellActor, cellId: string, facultyId: string): Promise<void> {
  const cell = await getCell(db, user.collegeId, cellId);
  if (cell.headUid !== user.uid) throw forbidden("Only the Faculty Head can remove coordinators.");
  const ref = coordinators(db, user.collegeId).doc(coordinatorId(cellId, facultyId));
  const row = (await ref.get()).data() as CellCoordinator | undefined;
  if (!row) throw new ApprovalError("NOT_FOUND", "Coordinator not found. It may have been deleted.", 404);
  await ref.set({ ...row, active: false });
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_COORDINATOR_CHANGED", performedBy: user.uid, performedByName: user.name, targetId: cellId, details: { coordinator: row.name, department: row.department, added: false } });
}

// ── cell events ──────────────────────────────────────────────────────────────

async function checkUploads(urls: (string | undefined)[], collegeId: string) {
  if (urls.some((u) => u && !isOwnUploadUrl(u, collegeId))) throw invalid("Images must be uploaded through this form");
}

/**
 * A coordinator raises an event for their own department (Faculty Head, then HOD; the Principal only sees it). The Faculty
 * Head raises a whole-college event (the Principal decides). Who the person is in the cell is read here, never sent.
 */
export async function raiseCellEvent(db: Firestore, user: CellActor, cellId: string, raw: unknown): Promise<CellEventRequest> {
  const input = parse(() => cellEventInputSchema.parse(raw));
  await checkUploads([input.bannerUrl, input.logoUrl], user.collegeId);
  const cell = await getCell(db, user.collegeId, cellId);
  if (cell.status !== "ACTIVE") throw invalid("This forum is not active.");

  let department: string | undefined;
  if (input.audience === "COLLEGE") {
    if (cell.headUid !== user.uid) throw forbidden("Only the Faculty Head raises a whole-college event.");
  } else {
    const mine = (await coordinators(db, user.collegeId).doc(coordinatorId(cellId, await facultyIdOf(db, user.collegeId, user.uid))).get()).data() as CellCoordinator | undefined;
    if (!mine?.active) throw forbidden("Only a coordinator of this forum raises a department event.");
    department = mine.department;
  }

  const identity = await resolveEmployeeIdentity(db, user.collegeId, user.uid);
  const { audience, departments, songIds, ...rest } = input;
  // The browser names songs only; what they are is read from the list.
  const songs = songIds?.length ? await songsForEvent(db, await locationOfCollege(db, user.collegeId), songIds) : [];
  if (!songs) throw invalid("A song you added is no longer in the list. Remove it and try again.");
  const payload: CellEventPayload = {
    ...rest, cellId, cellName: cell.name, audience, ...(department ? { department } : {}),
    departments: eligibleDepartments(audience, department, departments), facultyName: identity?.name || user.name,
    ...(songs.length ? { songs } : {}),
  };
  const req = await eventEngine(db).submit(ctxOf(db, user), {
    collegeId: user.collegeId, scope: department ?? "COLLEGE", requester: { uid: user.uid, name: payload.facultyName, type: "FACULTY" }, payload, chain: eventChainFor(audience),
  });
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_EVENT_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: req.id, details: { title: payload.title, cell: cell.name, audience } });
  return req;
}

async function facultyIdOf(db: Firestore, collegeId: string, uid: string): Promise<string> {
  const snap = await collegeDoc(db, collegeId).collection("facultyMembers").where("userUid", "==", uid).limit(1).get();
  return snap.docs[0]?.id ?? "-";
}

export async function decideCellEvent(db: Firestore, user: CellActor, id: string, decision: "APPROVE" | "REJECT", remark?: string) {
  const req = await eventEngine(db).decide(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, decision, remark });
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_EVENT_DECIDED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { title: req.payload.title, status: req.status, ...(remark ? { remark } : {}) } });
  return req;
}

export const cancelCellEvent = (db: Firestore, user: CellActor, id: string, remark?: string) =>
  eventEngine(db).cancel(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, remark });

async function headedCellIds(db: Firestore, user: CellActor): Promise<string[]> {
  return (await cellsCollection(db, user.collegeId).where("headUid", "==", user.uid).get()).docs.map((d) => d.id);
}

/**
 * Events: mine (I raised), inbox (waiting for MY decision: a Head's cells, an HOD's departments, the Principal's college events)
 * or all I may see (Principal: every event, department ones view only; HOD: their departments; Head: their cells).
 */
/** The department(s) a faculty member belongs to, from their faculty record. */
export async function facultyDepartmentsOf(db: Firestore, collegeId: string, uid: string): Promise<string[]> {
  const snap = await collegeDoc(db, collegeId).collection("facultyMembers").where("userUid", "==", uid).limit(1).get();
  const d = snap.docs[0]?.data() as { department?: string; secondaryDepartment?: string } | undefined;
  return [d?.department, d?.secondaryDepartment].filter((x): x is string => !!x);
}

/**
 * Who sees an APPROVED event: the Principal / Vice Principal and every HOD see all of them; any faculty member sees the whole-college
 * ones and the ones of their own department. Events still waiting for a decision stay with the people in their approval route.
 */
async function sawApproved(db: Firestore, user: CellActor, req: CellEventRequest): Promise<boolean> {
  if (req.status !== "APPROVED") return false;
  if (isPrincipal(user.roles) || user.roles.includes("HOD") || req.scope === "COLLEGE") return true;
  return (await facultyDepartmentsOf(db, user.collegeId, user.uid)).includes(req.scope);
}

export type EventView = RequestView | "published";

export async function listCellEvents(db: Firestore, user: CellActor, view: EventView, opts?: ListOptions): Promise<CellEventRequest[]> {
  if (view === "published") {
    const scopes = isPrincipal(user.roles) || user.roles.includes("HOD") ? [...(await allDepartmentNames(db, user.collegeId)), "COLLEGE"] : ["COLLEGE", ...(await facultyDepartmentsOf(db, user.collegeId, user.uid))];
    return (await store(db).listByScope<CellEventPayload>(user.collegeId, CELL_EVENT_KIND, scopes, { limit: 200, ...opts })).filter((r) => r.status === "APPROVED");
  }
  if (view === "mine") return store(db).listByRequester<CellEventPayload>(user.collegeId, CELL_EVENT_KIND, user.uid, opts);
  if (view === "inbox") {
    const keys: string[] = (await headedCellIds(db, user)).map((id) => `HEAD|${id}`);
    if (user.roles.includes("HOD")) for (const d of await ownDepartmentsOf(db, user)) keys.push(`HOD|${d}`);
    if (isPrincipal(user.roles)) keys.push("PRINCIPAL|*");
    return store(db).listByPendingKeys<CellEventPayload>(user.collegeId, CELL_EVENT_KIND, keys, opts);
  }
  const headed = await headedCellIds(db, user);
  const scopes = isPrincipal(user.roles) ? [...(await allDepartmentNames(db, user.collegeId)), "COLLEGE"]
    : user.roles.includes("HOD") ? await ownDepartmentsOf(db, user)
      : headed.length ? [...(await allDepartmentNames(db, user.collegeId)), "COLLEGE"] : [];
  const rows = await store(db).listByScope<CellEventPayload>(user.collegeId, CELL_EVENT_KIND, scopes, opts);
  return isPrincipal(user.roles) || user.roles.includes("HOD") ? rows : rows.filter((r) => headed.includes(r.payload.cellId));
}

/** May this login see this event? Whoever raised it, the forum's Head, the department's HOD, the Principal / Vice Principal; once approved, also the audiences in `sawApproved`. */
export async function canViewCellEvent(db: Firestore, user: CellActor, req: CellEventRequest): Promise<boolean> {
  if (req.requesterUid === user.uid || isPrincipal(user.roles)) return true;
  if (user.roles.includes("HOD") && (await ownDepartmentsOf(db, user)).includes(req.scope)) return true;
  const cell = (await cellsCollection(db, user.collegeId).doc(req.payload.cellId).get()).data() as Cell | undefined;
  if (cell?.headUid === user.uid) return true;
  return sawApproved(db, user, req);
}

export async function getCellEvent(db: Firestore, user: CellActor, id: string): Promise<CellEventRequest> {
  const req = await store(db).get<CellEventPayload>(user.collegeId, id);
  // Same answer for "doesn't exist" and "not yours" so ids can't be probed.
  if (!req || req.kind !== CELL_EVENT_KIND || !(await canViewCellEvent(db, user, req))) throw new ApprovalError("NOT_FOUND", "Event not found. It may have been deleted.", 404);
  return req;
}
