import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import type { ListOptions, SearchPage } from "@/lib/approvals";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { editableDepartmentsOf } from "@/lib/departments/yearOwnership";
import { headsRequest } from "./directory";
import { searchAll, searchAny } from "./paging";
import { FACULTY_RAISER_ROLES, hasAnyRole, oversees, viewsCollege } from "./roles";
import { hodOwnership, oversightSpecs } from "./scoping";
import { byOwnerDepartment, byPendingKeys, byProofState, byRequester, byStudentIds, spec } from "./specs";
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

/** What waits for this login's decision (pending approvals + submitted post-event proofs), one page. */
export async function listInboxPage(db: Firestore, user: ActingUser, opts?: ListOptions): Promise<PermissionPage> {
  const eng = store(db);
  if (oversees(user.roles)) {
    const [pending, awaiting] = await Promise.all([oversightSpecs(db, user, [], "PENDING"), oversightSpecs(db, user, [byProofState("SUBMITTED")], "APPROVED")]);
    return searchAny(eng, user.collegeId, [...pending, ...awaiting], opts);
  }
  const keys = await inboxKeys(db, user);
  const hodKeys = keys.filter((k) => k.startsWith("HOD|"));
  const otherKeys = keys.filter((k) => !k.startsWith("HOD|"));
  const specs = [];
  if (otherKeys.length > 0) specs.push(spec([byPendingKeys(otherKeys)]));
  if (hodKeys.length > 0) {
    // The key says which department the request sits in; the year owner decides whether it is THIS HOD's.
    const own = await hodOwnership(db, user.collegeId, user.uid, !!user.hodActiveOnly);
    for (const d of own.owned) specs.push(spec([byPendingKeys(hodKeys), byOwnerDepartment(d)]));
    if (own.children.length > 0) specs.push(spec([byPendingKeys(own.children.map((c) => `HOD|${c}`))]));
    specs.push(...await oversightSpecs(db, user, [byProofState("SUBMITTED")], "APPROVED"));
  }
  return searchAny(eng, user.collegeId, specs, opts);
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

/**
 * Requests that still hold these students' days: waiting for a decision, or approved and waiting for proof. One indexed
 * query per state, narrowed to the students themselves - a clash check never reads a whole department.
 */
export async function openRequestsOfStudents(db: Firestore, collegeId: string, studentIds: readonly string[]): Promise<PermissionRequest[]> {
  if (studentIds.length === 0) return [];
  const ids = byStudentIds(studentIds);
  return searchAll(store(db), collegeId, [
    spec([ids], "PENDING"),
    ...["PENDING", "SUBMITTED", "RETURNED"].map((state) => spec([ids, byProofState(state)], "APPROVED")),
  ]);
}
