import type { Firestore } from "firebase-admin/firestore";
import { ZodError } from "zod";
import { ApprovalError, resolveLimits } from "@/lib/approvals";
import type { ApprovalEvent } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { loadStudentsByIds } from "@/lib/students/loadStudents";
import { appendPermissionAuditInTx, diffPayload, type PermissionAuditAction } from "./audit";
import { academicDateWindow } from "./calendarWindow";
import { categoryTypeKeys, findCategory } from "./categories";
import { requestClassDays } from "./classDays";
import { loadPermissionConfig } from "./configStore";
import { findClash } from "./create";
import { headsRequest } from "./directory";
import { loadGuide } from "./guide";
import { editInputSchema, MAX_PROOF_FILES, mergeEdit, touchesCoverage, touchesText, withDocuments, type EditInput } from "./editRules";
import { createPermissionEventSink } from "./notifications";
import { getRequest } from "./queries";
import { checkLimits, isOwnProofUrl, ownProofBucket, resolveProofLater, resolveProofRequired } from "./rules";
import { oversees } from "./roles";
import { DEFAULT_LIMITS, type ActingUser, type PermissionPayload, type PermissionRequest } from "./types";
import { store } from "./wiring";

// Use-cases that change a request AFTER it was raised, for the HOD (edit, send back, add documents for the student) and for
// the requester (correct and resubmit). Every one of them
//   - re-checks who may do it against the live request,
//   - writes the change and its audit entry in ONE transaction (audit.ts), and
//   - leaves the approval chain itself alone: nobody's decision is rewritten, only the request's own details.

const invalid = (message: string, status = 400) => new ApprovalError("INVALID", message, status);

function parseEdit(raw: unknown): EditInput {
  try { return editInputSchema.parse(raw ?? {}); } catch (err) {
    if (err instanceof ZodError) throw invalid(err.issues[0]?.message ?? "Invalid request");
    throw err;
  }
}

/** The department's HOD (by year ownership) or the Principal / Vice Principal. Never the requester, never a student. */
export async function mayManage(db: Firestore, user: ActingUser, req: PermissionRequest): Promise<boolean> {
  if (req.requesterUid === user.uid) return false;
  if (oversees(user.roles)) return true;
  return headsRequest(db, user.collegeId, user.uid, user.roles, req);
}

async function managed(db: Firestore, user: ActingUser, id: string) {
  const req = await getRequest(db, user, id); // 404 for anyone who may not even see it
  if (!(await mayManage(db, user, req))) throw new ApprovalError("FORBIDDEN", "Only the department's HOD, the Vice Principal or the Principal can do this.", 403);
  return req;
}

const requesterLink = (type: string) => (type === "STUDENT" ? "/student/permissions" : "/panel/student-permissions");
const summary = (p: PermissionPayload) => `${p.title} (${p.fromDate === p.toDate ? dmy(p.fromDate) : `${dmy(p.fromDate)} to ${dmy(p.toDate)}`})`;

async function tellRequester(db: Firestore, req: PermissionRequest, type: string, title: string, message: string) {
  try {
    const uids = new Set<string>([req.requesterUid, ...req.payload.studentUids]);
    for (const uid of uids) await notify(db, req.collegeId, uid, type, title, message, requesterLink(uid === req.requesterUid ? req.requesterType : "STUDENT"));
  } catch { /* best-effort */ }
}

/** A faculty guide added after the request was raised is told, as one named at the start is. */
async function tellNewGuide(db: Firestore, user: ActingUser, before: PermissionRequest, next: PermissionRequest) {
  const uid = next.payload.guideUid;
  if (!uid || uid === before.payload.guideUid || uid === user.uid) return;
  try {
    await notify(db, next.collegeId, uid, "STUDENT_PERMISSION_GUIDE", "Permission request under your guidance",
      `${next.requesterName}: ${summary(next.payload)} is under your guidance. See it under Permissions > Involving Me.`, "/panel/student-permissions");
  } catch { /* best-effort */ }
}

interface Change {
  action: PermissionAuditAction;
  event: ApprovalEvent["action"];
  payload: PermissionPayload;
  /** Overrides on the request itself (the escalation deadline, when a return pauses it / a resubmit restarts it). */
  escalateAt?: string | null;
  remark?: string;
}

/** One transaction: version check, new payload, history line, audit entry. */
async function commit(db: Firestore, user: ActingUser, before: PermissionRequest, change: Change): Promise<PermissionRequest> {
  const now = new Date().toISOString();
  const changes = diffPayload(before.payload, change.payload);
  return store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, before.id, async (cur, tx) => {
    if (cur.version !== before.version || cur.status !== before.status) throw new ApprovalError("CONFLICT", "This request was changed by someone else - reload and try again", 409);
    const stage = cur.chain[cur.stageIndex];
    const event: ApprovalEvent = { action: change.event, at: now, actorUid: user.uid, actorName: user.name, ...(stage ? { stage } : {}), ...(change.remark ? { remark: change.remark } : {}) };
    const next: PermissionRequest = {
      ...cur, payload: change.payload, history: [...cur.history, event], version: cur.version + 1, updatedAt: now,
      ...(change.escalateAt !== undefined ? { escalateAt: change.escalateAt } : {}),
    };
    appendPermissionAuditInTx(tx as never, db, user.collegeId, {
      requestId: cur.id, action: change.action, actorUid: user.uid, actorName: user.name, actorRoles: [...user.roles], at: now,
      ...(change.remark ? { remark: change.remark } : {}), ...(Object.keys(changes).length ? { changes } : {}),
    });
    return { next, result: next };
  });
}

/** Validates an edit against the live rules and returns the payload it produces. */
async function plan(db: Firestore, user: ActingUser, cur: PermissionRequest, input: EditInput): Promise<PermissionPayload> {
  if (cur.status !== "PENDING" && cur.status !== "APPROVED") throw invalid("This request is closed and can no longer be changed.", 409);
  const coverage = touchesCoverage(input);
  if (coverage && cur.status !== "PENDING") throw invalid("Dates and periods can't be changed after approval, because attendance has been set from them. Revoke it and raise a new request instead.", 409);
  if (!coverage && !touchesText(input)) throw invalid("Change at least one detail.");
  const relocated = input.eventLocation !== undefined && input.eventLocation !== cur.payload.eventLocation;
  if (relocated && cur.status !== "PENDING") throw invalid("The event location can't be changed after approval.", 409);

  const from = input.fromDate ?? cur.payload.fromDate;
  const to = input.toDate ?? cur.payload.toDate;
  const students = coverage ? await loadStudentsByIds(db, user.collegeId, cur.payload.students.map((s) => s.id)) : [];
  const classDays = coverage ? await requestClassDays(db, user.collegeId, from, to, students, cur.scope) : null;
  const merged = mergeEdit(cur.payload, input, classDays);
  if ("error" in merged) throw invalid(merged.error);

  if (input.guideUid !== undefined && input.guideUid !== (cur.payload.guideUid ?? "")) {
    if (input.guideUid) Object.assign(merged.payload, await loadGuide(db, user.collegeId, input.guideUid));
    else { delete merged.payload.guideUid; delete merged.payload.guideName; }
  }

  if (coverage || relocated) {
    const config = await loadPermissionConfig(db, user.collegeId);
    const category = findCategory(cur.payload.categoryId);
    const typeKeys = category ? categoryTypeKeys(category) : [];
    const layers = [config.departments?.[cur.scope]?.override?.limits, config.college?.limits];
    const internal = merged.payload.eventLocation === "INTERNAL";
    // Moving a request between internal and external changes what proof it needs, now or after the event.
    const proofLater = relocated ? !internal && resolveProofLater(layers, typeKeys) : !!cur.payload.proofLater;
    if (relocated) merged.payload.proofLater = proofLater;
    const proofRequired = internal || proofLater ? false : resolveProofRequired(layers, typeKeys);
    if (relocated && proofRequired && merged.payload.proof.length === 0) throw invalid("External events need proof. Add a document to the request first.");
    const limits = { ...resolveLimits(config, DEFAULT_LIMITS, cur.scope), proofRequired };
    // Only new dates are re-checked against the date limits: a location change alone must not fail on an older request.
    const errors = !coverage ? [] : checkLimits(
      { categoryId: cur.payload.categoryId, otherCategory: merged.payload.otherCategory, fromDate: merged.payload.fromDate, toDate: merged.payload.toDate, proof: merged.payload.proof },
      limits, { studentCount: cur.payload.students.length, typeDisabled: false, today: istDateKey(), calendar: await academicDateWindow(db, user.collegeId, students), classDays: merged.payload.coverageDates.length },
    );
    if (errors.length) throw invalid(errors.join(". "));
    const clash = !coverage ? null : await findClash(db, user.collegeId, cur.scope, cur.payload.students, merged.payload.coverageDates, { periods: merged.payload.periods, periodsByDate: merged.payload.periodsByDate }, cur.id);
    if (clash) throw invalid(`${clash.name} already has a permission covering ${dmy(clash.date)}`);
  }
  if (Object.keys(diffPayload(cur.payload, merged.payload)).length === 0) throw invalid("Nothing changed.");
  return merged.payload;
}

/** HOD (or Principal / Vice Principal): change the title, reason, venue, dates or periods. Dates and periods only before approval. */
export async function editRequest(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<PermissionRequest> {
  const input = parseEdit(raw);
  const cur = await managed(db, user, id);
  const payload = await plan(db, user, cur, input);
  const next = await commit(db, user, cur, { action: "EDITED", event: "EDIT", payload, remark: input.remark });
  await tellNewGuide(db, user, cur, next);
  await tellRequester(db, next, "STUDENT_PERMISSION_EDITED", "Permission request updated", `${user.name} updated your request ${summary(next.payload)}.${input.remark ? ` ${input.remark}` : ""}`);
  return next;
}

/** HOD sends a pending request back to whoever raised it. It stays where it is but cannot be decided, nor time out, until resubmitted. */
export async function returnForCorrection(db: Firestore, user: ActingUser, id: string, remark: string | undefined): Promise<PermissionRequest> {
  const note = remark?.trim() ?? "";
  if (note.length < 3) throw invalid("Say what needs to be corrected.");
  const cur = await managed(db, user, id);
  if (cur.status !== "PENDING") throw invalid("Only a request that is waiting for a decision can be sent back.", 409);
  if (cur.payload.correction?.status === "OPEN") throw invalid("This request has already been sent back.", 409);
  const correction = { status: "OPEN" as const, remark: note.slice(0, 500), requestedBy: { uid: user.uid, name: user.name }, requestedAt: new Date().toISOString() };
  const next = await commit(db, user, cur, { action: "RETURNED", event: "RETURN", payload: { ...cur.payload, correction }, escalateAt: null, remark: note.slice(0, 500) });
  await tellRequester(db, next, "STUDENT_PERMISSION_RETURNED", "Permission request sent back", `${user.name} sent back ${summary(next.payload)} for correction: ${note}`);
  return next;
}

/** The requester corrects a request that was sent back (optionally changing details) and puts it back in front of the approver. */
export async function resubmitRequest(db: Firestore, user: ActingUser, id: string, raw: unknown): Promise<PermissionRequest> {
  const input = parseEdit(raw);
  const cur = await getRequest(db, user, id);
  if (cur.requesterUid !== user.uid) throw new ApprovalError("FORBIDDEN", "Only the person who raised this request can resubmit it.", 403);
  if (cur.status !== "PENDING" || cur.payload.correction?.status !== "OPEN") throw invalid("This request has not been sent back for correction.", 409);
  const changed = touchesCoverage(input) || touchesText(input);
  const payload = changed ? await plan(db, user, cur, input) : cur.payload;
  const now = new Date();
  const hours = cur.stageHours?.[cur.stageIndex];
  const escalateAt = typeof hours === "number" && hours >= 1 && cur.stageIndex < cur.chain.length - 1 ? new Date(now.getTime() + hours * 3_600_000).toISOString() : null;
  const next = await commit(db, user, cur, {
    action: "RESUBMITTED", event: "RESUBMIT", escalateAt, remark: input.remark,
    payload: { ...payload, correction: { ...cur.payload.correction!, status: "RESOLVED", resolvedAt: now.toISOString() } },
  });
  await tellNewGuide(db, user, cur, next);
  try { await createPermissionEventSink(db)(user.collegeId, "ADVANCED", next); } catch { /* the approver is told best-effort */ }
  return next;
}

/** Adds documents to a request: the requester's own, or an HOD / Principal / Vice Principal uploading on the student's behalf. */
export async function addDocuments(db: Firestore, user: ActingUser, id: string, files: unknown): Promise<PermissionRequest> {
  const cur = await getRequest(db, user, id);
  const asManager = await mayManage(db, user, cur);
  if (cur.requesterUid !== user.uid && !asManager) throw new ApprovalError("FORBIDDEN", "Unable to add documents to this request. You do not have access to it.", 403);
  if (cur.status !== "PENDING" && cur.status !== "APPROVED") throw invalid("This request is closed and can no longer be changed.", 409);
  const list = Array.isArray(files) ? files : [];
  const clean = list.flatMap((f) => (f && typeof f === "object" && typeof (f as { url?: unknown }).url === "string" && typeof (f as { name?: unknown }).name === "string"
    ? [{ url: (f as { url: string }).url.trim(), name: (f as { name: string }).name.trim().slice(0, 200) }] : []));
  if (clean.length === 0) throw invalid("Choose at least one file.");
  // Only files this module's own upload produced for this college - never an arbitrary link.
  if (clean.some((f) => !f.name || !isOwnProofUrl(f.url, user.collegeId, user.uid, ownProofBucket()))) throw invalid("Documents must be uploaded through this form.");
  const proof = withDocuments(cur.payload.proof, clean, { uid: user.uid, name: user.name, onBehalf: cur.requesterUid !== user.uid }, new Date().toISOString());
  if (proof.length === cur.payload.proof.length) throw invalid("Those documents are already attached.");
  if (proof.length > MAX_PROOF_FILES) throw invalid(`A request can carry at most ${MAX_PROOF_FILES} documents.`);
  const next = await commit(db, user, cur, { action: "DOCUMENTS_ADDED", event: "DOCUMENT", payload: { ...cur.payload, proof }, remark: cur.requesterUid !== user.uid ? "Uploaded on behalf of the student" : undefined });
  if (cur.requesterUid !== user.uid) await tellRequester(db, next, "STUDENT_PERMISSION_EDITED", "Document added to your request", `${user.name} added ${clean.length} document${clean.length === 1 ? "" : "s"} to ${summary(next.payload)}.`);
  return next;
}
