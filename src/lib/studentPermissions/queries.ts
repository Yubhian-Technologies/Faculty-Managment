import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import type { ListOptions, SearchPage } from "@/lib/approvals";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { editableDepartmentsOf } from "@/lib/departments/yearOwnership";
import { headsRequest } from "./directory";
import { searchAll, searchAny } from "./paging";
import { FACULTY_RAISER_ROLES, hasAnyRole, oversees, viewsCollege } from "./roles";
import { hodOwnership, oversightSpecs } from "./scoping";
import { byAltPendingKeys, byOwnerDepartment, byPendingKeys, byProofState, byRequester, byStudentIds, spec } from "./specs";
import { PERMISSION_KIND, type ActingUser, type PermissionPayload, type PermissionRequest } from "./types";
import { store } from "./wiring";

// Use-cases that only READ requests: the inbox, my requests, oversight lists, a single request, and who may see what.
// Every list here is ONE indexed query per spec (specs.ts / scoping.ts), newest first, a page at a time. Nothing loads a
// department and filters it afterwards.

export type PermissionPage = SearchPage<PermissionPayload>;
const items = async (page: Promise<PermissionPage>) => (await page).items;

/** "<stage>|<scope>" inbox keys for everything this login can currently decide. */
export async function inboxKeys(db: Firestore, user: ActingUser): Promise<string[]> {
  const keys: string[] = [];
  if (user.roles.includes("HOD")) for (const d of await editableDepartmentsOf(db, user)) keys.push(`HOD|${d}`);
  if (user.roles.includes("VICE_PRINCIPAL")) keys.push("VICE_PRINCIPAL|*");
  if (user.roles.includes("PRINCIPAL")) keys.push("PRINCIPAL|*");
  // Any teaching login may be a class incharge; the key is the incharge id recorded on the request.
  if (hasAnyRole(user.roles, FACULTY_RAISER_ROLES)) {
    keys.push(`MENTOR|${user.uid}`, `DELEGATED_FACULTY|${user.uid}`);
    for (const id of await getFacultyIdCandidates(db, user.collegeId, user.uid)) keys.push(`CLASS_INCHARGE|${id}`);
  }
  return Array.from(new Set(keys));
}

/**
 * The specs for "pending and waiting at a step this login holds". The HOD key only says which department the request sits
 * in, so it is paired with the department that owns the students' year - otherwise another HOD's requests come with it.
 */
export async function pendingSpecs(db: Firestore, user: ActingUser) {
  const keys = await inboxKeys(db, user);
  const hodKeys = keys.filter((k) => k.startsWith("HOD|"));
  const otherKeys = keys.filter((k) => !k.startsWith("HOD|"));
  const specs = otherKeys.length > 0 ? [spec([byPendingKeys(otherKeys)]), spec([byAltPendingKeys(otherKeys)])] : [];
  if (hodKeys.length > 0) {
    const own = await hodOwnership(db, user.collegeId, user.uid, !!user.hodActiveOnly);
    for (const d of own.owned) specs.push(spec([byPendingKeys(hodKeys), byOwnerDepartment(d)]), spec([byAltPendingKeys(hodKeys), byOwnerDepartment(d)]));
    const childKeys = own.children.map((c) => `HOD|${c}`);
    if (childKeys.length > 0) specs.push(spec([byPendingKeys(childKeys)]), spec([byAltPendingKeys(childKeys)]));
  }
  return specs;
}

/** A request sent back for correction is with its requester: it is not waiting for any approver. */
export const awaitsDecision = (r: PermissionRequest) => r.payload.correction?.status !== "OPEN";

/** What waits for this login's decision (pending approvals + submitted post-event proofs), one page. */
export async function listInboxPage(db: Firestore, user: ActingUser, opts?: ListOptions): Promise<PermissionPage> {
  const eng = store(db);
  const waiting = async (specs: Parameters<typeof searchAny>[2]) => {
    const page = await searchAny(eng, user.collegeId, specs, opts);
    return { ...page, items: page.items.filter((r) => awaitsDecision(r as PermissionRequest)) as PermissionRequest[] };
  };
  if (oversees(user.roles)) {
    const [pending, awaiting] = await Promise.all([oversightSpecs(db, user, [], "PENDING"), oversightSpecs(db, user, [byProofState("SUBMITTED")], "APPROVED")]);
    return waiting([...pending, ...awaiting]);
  }
  const specs = await pendingSpecs(db, user);
  if (user.roles.includes("HOD")) specs.push(...await oversightSpecs(db, user, [byProofState("SUBMITTED")], "APPROVED"));
  return waiting(specs);
}
export const listInbox = (db: Firestore, user: ActingUser, opts?: ListOptions) => items(listInboxPage(db, user, opts));

/** Requests this login raised, plus (for a student) those raised for them by faculty. */
export async function listMinePage(db: Firestore, user: ActingUser, opts?: ListOptions): Promise<PermissionPage> {
  return searchAny(store(db), user.collegeId, [
    spec([byRequester(user.uid)]),
    spec([{ field: "payload.studentUids", op: "array-contains", value: user.uid }]),
  ], opts);
}
export const listMine = (db: Firestore, user: ActingUser, opts?: ListOptions) => items(listMinePage(db, user, opts));

/** Everything in the departments this login oversees (HOD: theirs; Vice Principal / Principal / College Office: all). */
export async function listForOversightPage(db: Firestore, user: ActingUser, opts?: ListOptions): Promise<PermissionPage> {
  return searchAny(store(db), user.collegeId, await oversightSpecs(db, user), opts);
}
export const listForOversight = (db: Firestore, user: ActingUser, opts?: ListOptions) => items(listForOversightPage(db, user, opts));

/** May this login see this request? Requester, a covered student, their mentor, faculty guide, Specific Faculty approver, the department's HOD, Vice Principal / Principal, or its class incharge. */
export async function canView(db: Firestore, user: ActingUser, req: PermissionRequest): Promise<boolean> {
  if (req.requesterUid === user.uid || req.payload.studentUids.includes(user.uid)) return true;
  if (req.payload.mentorUids?.includes(user.uid) || req.payload.students.some((s) => s.mentorUid === user.uid)) return true;
  if (req.payload.guideUid === user.uid || req.payload.delegatedFacultyUid === user.uid) return true;
  if (oversees(user.roles) || viewsCollege(user.roles)) return true;
  if (await headsRequest(db, user.collegeId, user.uid, user.roles, req)) return true;
  if (req.payload.inchargeUid) return (await getFacultyIdCandidates(db, user.collegeId, user.uid)).includes(req.payload.inchargeUid);
  return false;
}

export async function getRequest(db: Firestore, user: ActingUser, id: string): Promise<PermissionRequest> {
  const req = await store(db).get<PermissionPayload>(user.collegeId, id);
  // Same answer for "doesn't exist" and "not yours" so ids can't be probed.
  if (!req || req.kind !== PERMISSION_KIND || !(await canView(db, user, req))) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  return req;
}

/** Students asked about in one query by `openRequestsOfStudents`. */
const CLASH_BATCH = 20;

/**
 * Requests that still hold these students' days: waiting for a decision, or approved and waiting for proof. One indexed
 * query per state, narrowed to the students themselves - a clash check never reads a whole department.
 */
export async function openRequestsOfStudents(db: Firestore, collegeId: string, studentIds: readonly string[]): Promise<PermissionRequest[]> {
  const out = new Map<string, PermissionRequest>();
  // Firestore counts every id of an `array-contains-any` against every other filter (at most 100 in all), so a large group
  // is asked for in batches. The same request can match two batches: kept once, by id.
  for (let i = 0; i < studentIds.length; i += CLASH_BATCH) {
    const ids = byStudentIds(studentIds.slice(i, i + CLASH_BATCH));
    const found = await searchAll(store(db), collegeId, [
      spec([ids], "PENDING"),
      ...["PENDING", "SUBMITTED", "RETURNED"].map((state) => spec([ids, byProofState(state)], "APPROVED")),
    ]);
    for (const r of found as PermissionRequest[]) out.set(r.id, r);
  }
  return Array.from(out.values());
}

/** Every approved or revoked request covering one student (their counsellor's report). One indexed query per status. */
export async function approvedPermissionsOfStudent(db: Firestore, collegeId: string, studentId: string): Promise<PermissionRequest[]> {
  const ids = byStudentIds([studentId]);
  return searchAll(store(db), collegeId, [spec([ids], "APPROVED"), spec([ids], "REVOKED")]) as Promise<PermissionRequest[]>;
}
