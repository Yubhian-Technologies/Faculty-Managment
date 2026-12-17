import type { Firestore } from "firebase-admin/firestore";
import { ZodError } from "zod";
import { APPROVAL_COLLECTION, ApprovalError } from "@/lib/approvals";
import type { ListOptions } from "@/lib/approvals";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { istDateKey } from "@/lib/attendance/istTime";
import { resolveFacultyMemberId, resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { getHolidayDateKeys } from "@/lib/leave/holidaysCount";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { validatePeriodSubstitutions } from "@/lib/leave/periodCoverage";
import { notify } from "@/lib/notify";
import { allDepartmentNames, ownDepartmentsOf } from "@/lib/studentPermissions/directory";
import { approversOf, eventSummary, FACULTY_LINK, STAGE_LINK } from "./notifications";
import {
  eventInputSchema, hasApproved, isEditable, isOwnUploadUrl, type EventInput, planBlockedReason, planInputSchema, reportBlockedReason, reportInputSchema,
} from "./rules";
import {
  EVENT_REQUEST_CHAIN, EVENT_REQUEST_KIND, MAX_PHOTOS,
  type ActingUser, type EventRequestPayload, type EventRequest,
} from "./types";
import { ctxOf, engine, store } from "./wiring";

// Application service for event requests: the use-cases the API routes call. Routes stay thin
// (authenticate, parse, call one of these, shape the response).

const invalid = (message: string) => new ApprovalError("INVALID", message, 400);

function parse<T>(run: () => T): T {
  try { return run(); } catch (err) {
    if (err instanceof ZodError) throw invalid(err.issues[0]?.message ?? "Invalid request");
    throw err;
  }
}

const OFFICE_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "ACCOUNTS"] as const;
const seesAll = (roles: readonly string[]) => OFFICE_ROLES.some((r) => roles.includes(r));

// ── raising ──────────────────────────────────────────────────────────────────

/** The fields of a request as the form sends them: what both kinds share, plus the ones only this kind has. */
function kindFields(input: EventInput): Omit<EventRequestPayload, "facultyName" | "department" | "plan" | "report"> {
  const shared = {
    eventType: input.eventType, title: input.title, startDate: input.startDate, endDate: input.endDate, venue: input.venue,
    description: input.description, expectedOutcomes: input.expectedOutcomes,
    ...(input.brochureUrl ? { brochureUrl: input.brochureUrl } : {}),
  };
  return input.eventType === "INTERNAL"
    ? { ...shared, targetAudience: input.targetAudience, accommodation: input.accommodation, budget: input.budget }
    : { ...shared, purpose: input.purpose, ...(input.registrationFee !== undefined ? { registrationFee: input.registrationFee } : {}) };
}

/** A faculty member raises a request. It is filed under their own department, whose HOD decides first. */
export async function createEvent(db: Firestore, user: ActingUser, raw: unknown): Promise<EventRequest> {
  const input = parse(() => eventInputSchema.parse(raw));
  if (input.brochureUrl && !isOwnUploadUrl(input.brochureUrl, user.collegeId)) throw invalid("The brochure must be uploaded through this form");
  const identity = await resolveEmployeeIdentity(db, user.collegeId, user.uid);
  if (!identity?.department) throw invalid("Your department isn't recorded yet. Contact the College Office.");

  const payload: EventRequestPayload = {
    ...kindFields(input),
    facultyName: identity.name || user.name, department: identity.department,
  };
  const req = await engine(db).submit(ctxOf(db, user), {
    collegeId: user.collegeId, scope: identity.department, requester: { uid: user.uid, name: identity.name || user.name, type: "FACULTY" },
    payload, chain: EVENT_REQUEST_CHAIN,
  });
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: req.id, details: { title: payload.title, department: payload.department } });
  return req;
}

// ── editing / deleting (only until the HOD acts) ─────────────────────────────

const requestDoc = (db: Firestore, collegeId: string, id: string) => db.collection("colleges").doc(collegeId).collection(APPROVAL_COLLECTION).doc(id);
const NO_LONGER_EDITABLE = "The HOD has already acted on this request, so it can no longer be changed. Use Withdraw instead.";

/** The faculty member corrects their request while it still waits at the HOD. The route is unchanged. */
export async function editRequest(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<EventRequest> {
  const input = parse(() => eventInputSchema.parse(raw));
  if (input.brochureUrl && !isOwnUploadUrl(input.brochureUrl, user.collegeId)) throw invalid("The brochure must be uploaded through this form");
  const ref = requestDoc(db, user.collegeId, id);
  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.data() as EventRequest | undefined;
    if (!cur || cur.kind !== EVENT_REQUEST_KIND || cur.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    if (!isEditable(cur)) throw new ApprovalError("INVALID", NO_LONGER_EDITABLE, 409);
    // The kind can't change once raised (an older request, from before there were two kinds, is External).
    if (input.eventType !== (cur.payload.eventType ?? "EXTERNAL")) throw invalid("The type of an event request can't be changed. Delete it and raise a new one.");
    const next: EventRequest = {
      ...cur, version: cur.version + 1, updatedAt: new Date().toISOString(),
      payload: { ...kindFields(input), facultyName: cur.payload.facultyName, department: cur.payload.department },
    };
    tx.set(ref, JSON.parse(JSON.stringify(next)));
    return next;
  });
  for (const uid of await approversOf(db, user.collegeId, "HOD", updated)) {
    if (uid !== user.uid) await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_PENDING", "Event request updated", `${updated.requesterName} (${updated.payload.department}) changed the request for ${eventSummary(updated.payload)}.`, STAGE_LINK.HOD);
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { title: updated.payload.title, edited: true } });
  return updated;
}

/** The faculty member removes a request nobody has acted on yet (they changed their mind). */
export async function deleteRequest(db: Firestore, user: ActingUser, id: string): Promise<void> {
  const ref = requestDoc(db, user.collegeId, id);
  const title = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as EventRequest | undefined;
    if (!cur || cur.kind !== EVENT_REQUEST_KIND || cur.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    if (!isEditable(cur)) throw new ApprovalError("INVALID", NO_LONGER_EDITABLE, 409);
    tx.delete(ref);
    return cur.payload.title;
  });
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_CANCELLED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { title, deleted: true } });
}

// ── deciding / withdrawing ───────────────────────────────────────────────────

export async function decide(db: Firestore, user: ActingUser, id: string, decision: "APPROVE" | "REJECT", remark?: string) {
  const req = await engine(db).decide(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, decision, remark });
  await writeAuditLogSafe(db, user.collegeId, {
    action: decision === "APPROVE" ? "EXTERNAL_EVENT_APPROVED" : "EXTERNAL_EVENT_REJECTED",
    performedBy: user.uid, performedByName: user.name, targetId: id, details: { title: req.payload.title, status: req.status, ...(remark ? { remark } : {}) },
  });
  return req;
}

export async function cancelRequest(db: Firestore, user: ActingUser, id: string, remark?: string) {
  const req = await engine(db).cancel(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, remark });
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_CANCELLED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { title: req.payload.title } });
  return req;
}

// ── reading ──────────────────────────────────────────────────────────────────

/** "<stage>|<scope>" inbox keys for everything this login can currently decide. */
export async function inboxKeys(db: Firestore, user: ActingUser): Promise<string[]> {
  const keys: string[] = [];
  if (user.roles.includes("HOD")) for (const d of await ownDepartmentsOf(db, user)) keys.push(`HOD|${d}`);
  if (user.roles.includes("PRINCIPAL") || user.roles.includes("VICE_PRINCIPAL")) keys.push("PRINCIPAL|*");
  // Requests raised before Accounts took over still wait at "COLLEGE_OFFICE" in their saved route: Accounts decides those too.
  if (user.roles.includes("ACCOUNTS")) keys.push("ACCOUNTS|*", "COLLEGE_OFFICE|*");
  return Array.from(new Set(keys));
}

/** What waits for this login's decision (not a request this login already approved at an earlier level). */
export const listInbox = async (db: Firestore, user: ActingUser, opts?: ListOptions) =>
  (await store(db).listByPendingKeys<EventRequestPayload>(user.collegeId, EVENT_REQUEST_KIND, await inboxKeys(db, user), opts))
    .filter((r) => !hasApproved(r, user.uid));

/** Requests this login raised. */
export const listMine = (db: Firestore, user: ActingUser, opts?: ListOptions) =>
  store(db).listByRequester<EventRequestPayload>(user.collegeId, EVENT_REQUEST_KIND, user.uid, opts);

/** Everything in the departments this login oversees (HOD: theirs; Principal / Vice Principal / Accounts: all). */
export async function listAll(db: Firestore, user: ActingUser, opts?: ListOptions): Promise<EventRequest[]> {
  let scopes: string[] = [];
  if (seesAll(user.roles)) scopes = await allDepartmentNames(db, user.collegeId);
  else if (user.roles.includes("HOD")) scopes = await ownDepartmentsOf(db, user);
  return store(db).listByScope<EventRequestPayload>(user.collegeId, EVENT_REQUEST_KIND, scopes, opts);
}

/** May this login see this request? The requester, the department's HOD, the Principal / Vice Principal or Accounts. */
export async function canView(db: Firestore, user: ActingUser, req: EventRequest): Promise<boolean> {
  if (req.requesterUid === user.uid || seesAll(user.roles)) return true;
  return user.roles.includes("HOD") && (await ownDepartmentsOf(db, user)).includes(req.scope);
}

export async function getRequest(db: Firestore, user: ActingUser, id: string): Promise<EventRequest> {
  const req = await store(db).get<EventRequestPayload>(user.collegeId, id);
  // Same answer for "doesn't exist" and "not yours" so ids can't be probed.
  if (!req || req.kind !== EVENT_REQUEST_KIND || !(await canView(db, user, req))) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  return req;
}

// ── after approval: work adjustment plan and participation report ────────────

async function ownRequest(db: Firestore, user: ActingUser, id: string): Promise<EventRequest> {
  const req = await store(db).get<EventRequestPayload>(user.collegeId, id);
  if (!req || req.kind !== EVENT_REQUEST_KIND || req.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  return req;
}

/** The faculty member lists who covers each class they will miss. Can be sent again until the event ends. */
export async function submitPlan(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<EventRequest> {
  const input = parse(() => planInputSchema.parse(raw));
  const req = await ownRequest(db, user, id);
  const blocked = planBlockedReason(req, istDateKey());
  if (blocked) throw new ApprovalError("INVALID", blocked, 409);

  const facultyMemberId = await resolveFacultyMemberId(db, user.collegeId, user.uid);
  const from = new Date(req.payload.startDate);
  const to = new Date(req.payload.endDate);
  const holidayDates = await getHolidayDateKeys(db, user.collegeId, from, to, req.payload.department);
  const checked = await validatePeriodSubstitutions({
    db, collegeId: user.collegeId, facultyMemberId, department: req.payload.department, fromDate: from, toDate: to,
    holidayDates, submitted: input.entries, mode: "PARTIAL", assignedByOverride: "APPLICANT",
  });
  if (!checked.ok) throw invalid(checked.error);

  const now = new Date().toISOString();
  const updated = await store(db).update<EventRequestPayload, EventRequest>(user.collegeId, id, async (cur) => {
    const next = {
      ...cur, version: cur.version + 1, updatedAt: now,
      payload: { ...cur.payload, plan: { submittedAt: now, entries: checked.resolved, ...(input.note ? { note: input.note } : {}) } },
    };
    return { next, result: next };
  });

  // Tell each colleague who now covers a class.
  const covers = new Map<string, number>();
  for (const e of checked.resolved) covers.set(e.substituteFacultyId, (covers.get(e.substituteFacultyId) ?? 0) + 1);
  for (const [facultyId, count] of covers) {
    const uid = await resolveLoginUidForFacultyMember(db, user.collegeId, facultyId);
    if (uid && uid !== user.uid) {
      await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_COVER", "You are covering classes",
        `${updated.requesterName} will attend ${eventSummary(updated.payload)} and asked you to cover ${count} period${count === 1 ? "" : "s"}.`, FACULTY_LINK);
    }
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_PLAN_SUBMITTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { periods: checked.resolved.length } });
  return updated;
}

/** After the event: summary, learnings, connections, outcomes and photographs. Can be sent again to correct it. */
export async function submitReport(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<EventRequest> {
  const input = parse(() => reportInputSchema.parse(raw));
  if (input.photos.length > MAX_PHOTOS) throw invalid(`Add at most ${MAX_PHOTOS} photographs`);
  if (input.photos.some((u) => !isOwnUploadUrl(u, user.collegeId))) throw invalid("Photographs must be uploaded through this form");
  const req = await ownRequest(db, user, id);
  const blocked = reportBlockedReason(req, istDateKey());
  if (blocked) throw new ApprovalError("INVALID", blocked, 409);

  const now = new Date().toISOString();
  const updated = await store(db).update<EventRequestPayload, EventRequest>(user.collegeId, id, async (cur) => {
    const next = { ...cur, version: cur.version + 1, updatedAt: now, payload: { ...cur.payload, report: { submittedAt: now, ...input } } };
    return { next, result: next };
  });

  for (const stage of ["HOD", "ACCOUNTS"] as const) {
    for (const uid of await approversOf(db, user.collegeId, stage, updated)) {
      if (uid !== user.uid) {
        await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_REPORT_SUBMITTED", "Participation report submitted",
          `${updated.requesterName} (${updated.payload.department}) submitted the report for ${eventSummary(updated.payload)}.`, STAGE_LINK[stage]);
      }
    }
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REPORT_SUBMITTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { photos: input.photos.length } });
  return updated;
}
