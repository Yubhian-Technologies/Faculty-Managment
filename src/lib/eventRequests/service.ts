import type { Firestore } from "firebase-admin/firestore";
import { ZodError } from "zod";
import { APPROVAL_COLLECTION, ApprovalError, pendingKeyFor } from "@/lib/approvals";
import type { ListOptions } from "@/lib/approvals";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { istDateKey } from "@/lib/attendance/istTime";
import { resolveApproverStageForHeldRoles } from "@/lib/leave/approvalRouting";
import { ownRequestRoles } from "@/lib/leave/officeSeat";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { notify } from "@/lib/notify";
import { designationLabel } from "@/lib/designations/config";
import { allDepartmentNames, ownDepartmentsOf } from "@/lib/departments/yearOwnership";
import { approversOf, eventSummary, FACULTY_LINK, STAGE_LINK } from "./notifications";
import {
  budgetIsNeeded, closureBlockedReason, closureInputSchema, eventChainFor, eventInputSchema, isDeletable, isEditable, isOwnUploadUrl, isReRequestable, type EventInput, reportBlockedReason, reportInputSchema, startDateBlockedReason,
} from "./rules";
import {
  CLOSURE_PENDING_KEY, EVENT_REQUEST_KIND, MAX_PHOTOS, NA,
  type ActingUser, type EventRequestPayload, type EventRequest, type EventRequestStage, type TravelBill,
} from "./types";
import { buildTravelBill } from "./travelBill";
import { addEventToProfile } from "./profileEntry";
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

/** The route for this requester, from the college's Leave Approval Routing (their leave tier is where an event request starts). */
async function routeFor(db: Firestore, user: ActingUser, hasDepartment: boolean) {
  const settings = await loadCollegeSettings(db, user.collegeId);
  const own = await ownRequestRoles(db, user.collegeId, user.uid, user.roles, "PANEL_MEMBER");
  return eventChainFor(resolveApproverStageForHeldRoles(settings.leaveApprovalRouting, own.heldRoles, "PANEL_MEMBER", hasDepartment));
}

const OFFICE_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "ACCOUNTS", "MANAGEMENT"] as const;
const seesAll = (roles: readonly string[]) => OFFICE_ROLES.some((r) => roles.includes(r));

// ── raising ──────────────────────────────────────────────────────────────────

/** The fields of a request as the form sends them. */
function kindFields(input: EventInput, advanceFacts: { designation: string; collegeName: string }): Omit<EventRequestPayload, "facultyName" | "department" | "plan" | "report"> {
  const needed = budgetIsNeeded(input);
  return {
    eventType: input.eventType, title: input.title, startDate: input.startDate, endDate: input.endDate, venue: input.venue,
    eventScope: input.eventScope, training: input.training, addToProfile: input.addToProfile !== false,
    ...(input.brochureUrl ? { brochureUrl: input.brochureUrl } : {}),
    budgetNeeded: needed,
    ...(needed && input.eventType === "INTERNAL" ? { budgetItems: input.budgetItems } : {}),
    ...(needed && input.eventType === "EXTERNAL" ? { estimatedBudget: input.estimatedBudget } : {}),
    ...(needed && input.advance ? { advance: { ...input.advance, ...advanceFacts } } : {}),
  };
}

/** Designation and college for the printed advance form (only read when an advance is asked for). */
async function advanceFactsOf(db: Firestore, user: ActingUser, input: EventInput) {
  if (!input.advance) return { designation: "", collegeName: "" };
  const college = db.collection("colleges").doc(user.collegeId);
  const [c, f] = await Promise.all([college.get(), college.collection("facultyMembers").where("userUid", "==", user.uid).limit(1).get()]);
  return {
    designation: String((f.docs[0]?.data() as { designation?: string } | undefined)?.designation ?? ""),
    collegeName: String((c.data() as { name?: string } | undefined)?.name ?? ""),
  };
}

/** A faculty member raises a request. It is filed under their own department, whose HOD decides first. */
export async function createEvent(db: Firestore, user: ActingUser, raw: unknown): Promise<EventRequest> {
  const input = parse(() => eventInputSchema.parse(raw));
  const dateBlocked = startDateBlockedReason(input.startDate, istDateKey());
  if (dateBlocked) throw invalid(dateBlocked);
  if (input.brochureUrl && !isOwnUploadUrl(input.brochureUrl, user.collegeId)) throw invalid("The brochure must be uploaded through this form");
  const identity = await resolveEmployeeIdentity(db, user.collegeId, user.uid);
  if (!identity?.department) throw invalid("Your department isn't recorded yet. Contact the College Office.");

  const payload: EventRequestPayload = {
    ...kindFields(input, await advanceFactsOf(db, user, input)),
    facultyName: identity.name || user.name, department: identity.department,
  };
  const req = await engine(db).submit(ctxOf(db, user), {
    collegeId: user.collegeId, scope: identity.department, requester: { uid: user.uid, name: identity.name || user.name, type: "FACULTY" },
    payload, chain: await routeFor(db, user, true),
  });
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: req.id, details: { title: payload.title, department: payload.department } });
  return req;
}

// ── editing / deleting (only until the HOD acts) ─────────────────────────────

const requestDoc = (db: Firestore, collegeId: string, id: string) => db.collection("colleges").doc(collegeId).collection(APPROVAL_COLLECTION).doc(id);
const NO_LONGER_EDITABLE = "This request can no longer be changed.";

/**
 * The faculty member changes their request. While it still waits at the HOD (nobody has acted) it is corrected in place.
 * Once it is fully approved they may still change it; that is a Re-Request: the whole route starts again (HOD, Principal,
 * Accounts) and it needs fresh approval from all three before it is final. A closed event can't be changed.
 */
export async function editRequest(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<EventRequest> {
  const input = parse(() => eventInputSchema.parse(raw));
  if (input.brochureUrl && !isOwnUploadUrl(input.brochureUrl, user.collegeId)) throw invalid("The brochure must be uploaded through this form");
  const ref = requestDoc(db, user.collegeId, id);
  let reRequested = false;
  const route = await routeFor(db, user, true);
  const advanceFacts = await advanceFactsOf(db, user, input);
  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.data() as EventRequest | undefined;
    if (!cur || cur.kind !== EVENT_REQUEST_KIND || cur.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    reRequested = isReRequestable(cur);
    if (!reRequested && !isEditable(cur)) throw new ApprovalError("INVALID", NO_LONGER_EDITABLE, 409);
    // The kind can't change once raised (an older request, from before there were two kinds, is External).
    if (input.eventType !== (cur.payload.eventType ?? "EXTERNAL")) throw invalid("The type of an event request can't be changed. Delete it and raise a new one.");
    const at = new Date().toISOString();
    const fields = { ...kindFields(input, advanceFacts), facultyName: cur.payload.facultyName, department: cur.payload.department };
    const base: EventRequest = { ...cur, version: cur.version + 1, updatedAt: at, payload: fields };
    const next: EventRequest = !reRequested ? base : {
      ...base,
      status: "PENDING", chain: route, stageIndex: 0, pendingKey: pendingKeyFor(route[0], route[0] === "HOD" ? cur.scope : "*"),
      escalateAt: null, effectStatus: "NONE", effectError: undefined, decidedAt: undefined,
      history: [...cur.history, { action: "SUBMIT", at, actorUid: user.uid, actorName: user.name, remark: "Re-request: changed after approval" }],
      payload: {
        ...fields, reRequests: (cur.payload.reRequests ?? 0) + 1,
        // The participation report stays; an older work adjustment plan is kept as stored (no longer added or shown).
        ...(cur.payload.report ? { report: cur.payload.report } : {}),
        ...(cur.payload.plan ? { plan: cur.payload.plan } : {}),
      },
    };
    tx.set(ref, JSON.parse(JSON.stringify(next)));
    return next;
  });
  for (const uid of await approversOf(db, user.collegeId, updated.chain[0], updated)) {
    if (uid !== user.uid) {
      await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_PENDING", reRequested ? "Event re-request awaiting your decision" : "Event request updated",
        `${updated.requesterName} (${updated.payload.department}) ${reRequested ? "changed an approved request, which needs fresh approval, for" : "changed the request for"} ${eventSummary(updated.payload)}.`, STAGE_LINK[updated.chain[0] as EventRequestStage]);
    }
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REQUESTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { title: updated.payload.title, edited: true, ...(reRequested ? { reRequest: true } : {}) } });
  return updated;
}

/** The requester deletes their own request at any stage. */
export async function deleteRequest(db: Firestore, user: ActingUser, id: string): Promise<void> {
  const ref = requestDoc(db, user.collegeId, id);
  const title = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as EventRequest | undefined;
    if (!cur || cur.kind !== EVENT_REQUEST_KIND || cur.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    if (!isDeletable(cur)) throw new ApprovalError("INVALID", NO_LONGER_EDITABLE, 409);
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
  if (user.roles.includes("MANAGEMENT")) keys.push("MANAGEMENT|*");
  if (user.roles.includes("ACCOUNTS")) keys.push("ACCOUNTS|*", "COLLEGE_OFFICE|*", CLOSURE_PENDING_KEY);
  return Array.from(new Set(keys));
}

/** What waits for this login's decision (not a request this login already approved at an earlier level). */
export const listInbox = async (db: Firestore, user: ActingUser, opts?: ListOptions) =>
  (await store(db).listByPendingKeys<EventRequestPayload>(user.collegeId, EVENT_REQUEST_KIND, await inboxKeys(db, user), opts))
    ;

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

// ── after approval: participation report ────────────

async function ownRequest(db: Firestore, user: ActingUser, id: string): Promise<EventRequest> {
  const req = await store(db).get<EventRequestPayload>(user.collegeId, id);
  if (!req || req.kind !== EVENT_REQUEST_KIND || req.requesterUid !== user.uid) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  return req;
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

/** The two things on the bill's header that only the server's records know: the college's name and the claimant's designation (N/A when not recorded). */
export async function travelBillHeader(db: Firestore, collegeId: string, requesterUid: string): Promise<{ collegeName: string; designation: string }> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const [college, faculty] = await Promise.all([collegeRef.get(), collegeRef.collection("facultyMembers").where("userUid", "==", requesterUid).limit(1).get()]);
  const designation = (faculty.docs[0]?.data() as { designation?: string } | undefined)?.designation?.trim();
  return { collegeName: (college.data()?.name as string | undefined)?.trim() || NA, designation: designation ? designationLabel(designation) : NA };
}

/**
 * Closing the event, by the faculty member who raised it, after the event ends. External: travel and daily allowance.
 * Internal: the bill particulars. Both: the certificate and the outcomes.
 * It is the final step: the request can't be changed afterwards. Accounts verifies it (verifyClosure), which is what adds
 * the event to the profile; a closure Accounts returned is corrected and sent again.
 */
export async function submitClosure(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<EventRequest> {
  const input = parse(() => closureInputSchema.parse(raw));
  if (!isOwnUploadUrl(input.certificateUrl, user.collegeId)) throw invalid("The certificate must be uploaded through this form");
  const req = await ownRequest(db, user, id);
  const blocked = closureBlockedReason(req, istDateKey());
  if (blocked) throw new ApprovalError("INVALID", blocked, 409);
  if (!req.payload.report) throw invalid("Submit the participation report before closing the event");

  const internal = (req.payload.eventType ?? "EXTERNAL") === "INTERNAL";
  if (internal && !input.bills?.length) throw invalid("Add the bill particulars");
  if (input.bills?.some((b) => b.proofUrl && !isOwnUploadUrl(b.proofUrl, user.collegeId))) throw invalid("Upload the bill image for every bill through this form");
  if (!internal && !input.travelBill) throw invalid("Fill in the Travelling Expenses Bill");
  const billFiles = [...(input.travelBill?.journeys ?? []).map((j) => j.proofUrl), input.travelBill?.stayProofUrl, ...Object.values(input.travelBill?.expenseProofs ?? {})].filter((u): u is string => !!u);
  if (billFiles.some((u) => !isOwnUploadUrl(u, user.collegeId))) throw invalid("Upload the tickets and expense proofs through this form");

  let travelBill: TravelBill | undefined;
  if (!internal && input.travelBill) {
    // The header is never typed: college, approvers and claimant come from the request itself.
    const { collegeName, designation } = await travelBillHeader(db, user.collegeId, req.requesterUid);
    const approvers = [...new Set(req.history.filter((h) => h.action === "APPROVE" && h.actorUid !== "system").map((h) => h.actorName))];
    travelBill = buildTravelBill(input.travelBill, {
      collegeName,
      tourApprovedBy: approvers.join(", ") || NA,
      claimantName: req.requesterName || NA,
      designation,
      tourAdvance: req.payload.advance?.amount, // from the request, never typed at closing
      purposeOfJourney: req.payload.purpose?.trim() || req.payload.title,
    });
  }

  const now = new Date().toISOString();
  const closure = {
    status: "PENDING" as const, submittedAt: now, certificateUrl: input.certificateUrl, outcomes: input.outcomes,
    ...(internal ? { bills: input.bills?.map((b) => (b.receipt ? { particulars: b.particulars, amount: b.amount, receipt: b.receipt } : b)) } : { travelBill }),
  };
  const updated = await store(db).update<EventRequestPayload, EventRequest>(user.collegeId, id, async (cur) => {
    // Re-checked inside the transaction: the request may have been closed or re-requested meanwhile.
    const stale = closureBlockedReason(cur, istDateKey());
    if (stale) throw new ApprovalError("INVALID", stale, 409);
    const next = { ...cur, version: cur.version + 1, updatedAt: now, pendingKey: CLOSURE_PENDING_KEY, payload: { ...cur.payload, closure } };
    return { next, result: next };
  });

  for (const stage of ["HOD", "PRINCIPAL", "ACCOUNTS"] as const) {
    for (const uid of await approversOf(db, user.collegeId, stage, updated)) {
      if (uid !== user.uid) {
        await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_REPORT_SUBMITTED", "Event closed",
          `${updated.requesterName} (${updated.payload.department}) submitted the closure for ${eventSummary(updated.payload)}${stage === "ACCOUNTS" ? " - verify it" : ""}.`, STAGE_LINK[stage]);
      }
    }
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REPORT_SUBMITTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { closure: true } });
  return updated;
}

/**
 * Accounts verifies a submitted closure (the event then goes into the faculty profile, with the certificate) or returns it
 * with a reason, so the faculty member can correct and send it again.
 */
export async function verifyClosure(db: Firestore, user: ActingUser, id: string, decision: "VERIFY" | "RETURN", reason?: string): Promise<EventRequest> {
  if (!user.roles.includes("ACCOUNTS")) throw new ApprovalError("FORBIDDEN", "Only Accounts verifies an event closure", 403);
  if (decision === "RETURN" && !reason?.trim()) throw invalid("Give a reason for returning the closure");
  const now = new Date().toISOString();
  const updated = await store(db).update<EventRequestPayload, EventRequest>(user.collegeId, id, async (cur) => {
    const closure = cur.payload.closure;
    if (cur.kind !== EVENT_REQUEST_KIND || !closure) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    if (cur.requesterUid === user.uid) throw new ApprovalError("FORBIDDEN", "You can't verify your own closure", 403);
    if (closure.status !== "PENDING") throw new ApprovalError("INVALID", "This closure is not waiting for verification.", 409);
    const next: EventRequest = {
      ...cur, version: cur.version + 1, updatedAt: now, pendingKey: null,
      payload: { ...cur.payload, closure: decision === "VERIFY"
        ? { ...closure, status: "VERIFIED", verifiedByName: user.name, verifiedAt: now }
        : { ...closure, status: "RETURNED", returnedByName: user.name, returnReason: reason!.trim() } },
    };
    return { next, result: next };
  });

  if (decision === "VERIFY") {
    // The event now goes into the faculty profile. If that fails it goes back to waiting, so it can be verified again.
    try {
      await addEventToProfile(db, user.collegeId, updated);
    } catch (err) {
      console.error("[event-requests] profile entry failed:", err);
      await store(db).update<EventRequestPayload, void>(user.collegeId, id, async (cur) => ({
        next: { ...cur, version: cur.version + 1, pendingKey: CLOSURE_PENDING_KEY, payload: { ...cur.payload, closure: { ...cur.payload.closure!, status: "PENDING" } } },
        result: undefined,
      }));
      throw new ApprovalError("INVALID", "Unable to add the event to the faculty profile. Verify it again.", 500);
    }
  }
  // The Principal is told the outcome too (for information).
  for (const uid of await approversOf(db, user.collegeId, "PRINCIPAL", updated)) {
    if (uid !== user.uid && uid !== updated.requesterUid) {
      await notify(db, user.collegeId, uid, "EXTERNAL_EVENT_REPORT_SUBMITTED", decision === "VERIFY" ? "Event closure verified" : "Event closure returned",
        `${updated.requesterName} (${updated.payload.department}): the closure for ${eventSummary(updated.payload)} was ${decision === "VERIFY" ? "verified by Accounts" : "returned by Accounts"}.`, STAGE_LINK.PRINCIPAL);
    }
  }
  await notify(db, user.collegeId, updated.requesterUid, "EXTERNAL_EVENT_REPORT_SUBMITTED", decision === "VERIFY" ? "Event closure verified" : "Event closure returned",
    decision === "VERIFY" ? `${eventSummary(updated.payload)} was verified and added to your profile.` : `${eventSummary(updated.payload)} was returned: ${reason!.trim()}. Correct the closure and send it again.`, FACULTY_LINK);
  await writeAuditLogSafe(db, user.collegeId, { action: "EXTERNAL_EVENT_REPORT_SUBMITTED", performedBy: user.uid, performedByName: user.name, targetId: id, details: { closure: decision, ...(reason?.trim() ? { reason: reason.trim() } : {}) } });
  return updated;
}
