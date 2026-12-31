import { ApprovalError } from "@/lib/approvals";
import type { Firestore } from "firebase-admin/firestore";
import { canView } from "./queries";
import { cancelApprovedAwaitingProof } from "./proofAfter";
import { canTransition, isProofOpen, lifecycleOf, type RequestAction } from "./lifecycle";
import { isStudentOnly } from "./roles";
import { istDateKey } from "@/lib/attendance/istTime";
import { pastAttendanceNeedsChoice } from "./revokeCutoff";
import { PERMISSION_KIND, type ActingUser, type PastAttendanceChoice, type PermissionPayload } from "./types";
import { ctxOf, engine, store } from "./wiring";

// Application service for student permissions: the use-cases the API routes call.
// Routes stay thin (authenticate, parse, call one of these, shape the response).
// The use-cases live next to this file, one concern each, and are re-exported here
// so callers have a single import:
//   create.ts        raise a request
//   queries.ts       inbox, my requests, oversight, one request, who may see it
//   configService.ts the routing configuration
//   directory.ts     what we ask OTHER modules (students, sections, departments)
// Deciding / withdrawing are thin calls into the approvals engine, defined below.

export type { ActingUser, PermissionRequest } from "./types";
export type { ProofReviewDecision } from "./proofAfter";
export { FACULTY_RAISER_ROLES } from "./roles";
export { createStudentRequest, createFacultyRequests } from "./create";
export { inboxKeys, listInbox, listMine, listForOversight, listInboxPage, listMinePage, listForOversightPage, canView, getRequest } from "./queries";
export { describeEditor, readConfig, writeConfig } from "./configService";
export { submitProof, reviewProof } from "./proofAfter";
export { addDocuments, editRequest, resubmitRequest, returnForCorrection } from "./edit";
export { listPermissionAudit } from "./audit";

// ── deciding / withdrawing ───────────────────────────────────────────────────

/** Whether an approval completes the whole request is the kind's policy (see studentPermissionKind.completesAllOnApprove). */
export const decide = (
  db: Firestore, user: ActingUser, id: string, decision: "APPROVE" | "REJECT", remark?: string, opts?: { proofLater?: boolean; expectedVersion?: number }
) =>
  engine(db).decide(ctxOf(db, user, opts?.proofLater), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, decision, remark, expectedVersion: opts?.expectedVersion });

export async function cancelRequest(db: Firestore, user: ActingUser, id: string, remark?: string, pastAttendance?: PastAttendanceChoice) {
  const cur = await store(db).get<PermissionPayload>(user.collegeId, id);
  if (cur?.kind === PERMISSION_KIND && isProofOpen(cur)) {
    if (cur.requesterUid === user.uid) return cancelApprovedAwaitingProof(db, user, id);
    // Anyone else ending it is revoking it: the same rights, and the same choice to keep or remove recorded attendance.
    if (!remark?.trim()) throw new ApprovalError("REMARK_REQUIRED", "Give a reason for withdrawing this request", 400);
    return revokeRequest(db, user, id, remark, pastAttendance);
  }
  return engine(db).cancel(ctxOf(db, user), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, remark });
}

/**
 * Revokes an approved request. When it already covers days up to today, `pastAttendance` is REQUIRED: the HOD must say
 * whether the attendance already recorded under it is kept (On Duty stays) or removed. The choice is stored on the request
 * and in the audit log by the kind, in the same transaction as the revoke.
 */
export async function revokeRequest(db: Firestore, user: ActingUser, id: string, remark: string, pastAttendance?: PastAttendanceChoice) {
  const cur = await store(db).get<PermissionPayload>(user.collegeId, id);
  if (cur?.kind === PERMISSION_KIND && cur.status === "APPROVED" && pastAttendanceNeedsChoice(cur.payload, istDateKey()) && !pastAttendance) {
    throw new ApprovalError("INVALID", "Choose whether to keep or remove the attendance already recorded under this permission.", 400);
  }
  return engine(db).revoke(ctxOf(db, user, undefined, pastAttendance ?? "KEEP"), { collegeId: user.collegeId, id, actor: { uid: user.uid, name: user.name }, remark });
}

/** Re-runs a failed after-approval step (e.g. updating already-marked sessions). Any approver may trigger it. */
export async function retryEffects(db: Firestore, user: ActingUser, id: string) {
  const req = await store(db).get<PermissionPayload>(user.collegeId, id);
  if (!req || req.kind !== PERMISSION_KIND) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  // A student (covered by a faculty-raised request) can see it but is never an approver.
  if (!(await canView(db, user, req)) || req.requesterUid === user.uid || isStudentOnly(user.roles)) throw new ApprovalError("FORBIDDEN", "Unable to retry this update. You do not have access to it.", 403);
  return engine(db).retryEffects(ctxOf(db, user), { collegeId: user.collegeId, id });
}

/**
 * Refuses an action the request's STATE does not allow (lifecycle.ts TRANSITIONS), before the use-case runs - so a stale
 * screen, a double click or a hand-made call gets a clear 409 instead of whatever the use-case happens to do. WHO may act is
 * still decided by the engine and the kind. Someone who cannot see the request gets the same "not found" as for a missing id.
 */
export async function assertActionAllowed(db: Firestore, user: ActingUser, id: string, action: RequestAction) {
  if (action === "RETRY") return; // re-runs a failed side effect; the state does not change
  const cur = await store(db).get<PermissionPayload>(user.collegeId, id);
  if (!cur || cur.kind !== PERMISSION_KIND) throw new ApprovalError("NOT_FOUND", "Request not found. It may have been deleted.", 404);
  if (canTransition(lifecycleOf(cur), action)) return;
  if (!(await canView(db, user, cur))) throw new ApprovalError("NOT_FOUND", "Request not found. It may have been deleted.", 404);
  throw new ApprovalError("CONFLICT", "This request has changed, so that action is no longer available. Refresh the page and try again.", 409);
}
