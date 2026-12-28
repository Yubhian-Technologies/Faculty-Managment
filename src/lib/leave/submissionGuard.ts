import type { Firestore } from "firebase-admin/firestore";
import { REQUESTS_COL } from "./balanceEngine";
import type { LeaveRequest } from "@/types/leave";
import { clashMessage, findLeaveClash } from "./overlap";
import { usesGrant } from "./otherGrantRules";
import { isExpiredPending } from "./expiry";

// A new request must not share a day with another live one (approved, or still waiting for a decision) - several
// requests may exist at once as long as their dates differ. That used to be "one outstanding request at a time":
// a check (read the person's requests) followed by a separate add() - two submissions landing together (a
// double-click, a retried request, two tabs) both passed the check and both created a request. The check and the
// create happen in ONE transaction that also reads-and-writes a per-employee guard document: concurrent submissions
// for the same person all touch that one document, so they serialise, and the later one re-runs its check against the
// earlier one's request instead of racing it (two identical submissions share their dates, so the second is refused).
//
// The guard collection is new and additive; a guard document carries no meaning beyond "the last submission's id",
// so it can never block anyone and needs no cleanup.

export const SUBMISSION_GUARDS_COL = (collegeId: string, db: Firestore) =>
  db.collection("colleges").doc(collegeId).collection("leaveSubmissionGuards");

const PENDING_STATUSES = new Set([
  "PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT",
]);

export function isPendingStatus(status: unknown): boolean {
  return typeof status === "string" && PENDING_STATUSES.has(status);
}

/** A new leave request would share a day with another live one. */
export class DuplicateLeaveSubmissionError extends Error {
  constructor(message = "You already have a leave request covering one or more of these dates.") {
    super(message);
    this.name = "DuplicateLeaveSubmissionError";
  }
}

/** Creates the request unless it shares a day with another live request of this employee. Returns the new id. */
export async function createLeaveRequestOnce(
  db: Firestore,
  collegeId: string,
  uid: string,
  newRequest: Omit<LeaveRequest, "id">,
  /** Another rule against the person's other requests; a returned message refuses the create. */
  refuse?: (existing: LeaveRequest[]) => string | null,
): Promise<string> {
  const requests = REQUESTS_COL(collegeId, db);
  const guardRef = SUBMISSION_GUARDS_COL(collegeId, db).doc(uid);
  const requestRef = requests.doc();

  await db.runTransaction(async (tx) => {
    // The guard FIRST, then the query - never both at once. A submission that commits after this
    // transaction read the guard rewrites it, so this one retries and then sees that request; read
    // together, the query could be from before that commit and the guard from after it, and both
    // submissions would be saved.
    await tx.get(guardRef);
    const existing = await tx.get(requests.where("uid", "==", uid));
    const clash = findLeaveClash(existing.docs.map((d) => d.data() as LeaveRequest), newRequest);
    if (clash) throw new DuplicateLeaveSubmissionError(clashMessage(clash));
    const refused = refuse?.(existing.docs.map((d) => d.data() as LeaveRequest));
    if (refused) throw new DuplicateLeaveSubmissionError(refused);
    // An HOD-enabled leave type (lib/leave/otherGrants.ts) serves one live request; checked here so two can't race.
    if (newRequest.otherGrantId && existing.docs.some((d) => {
      const r = d.data() as LeaveRequest;
      return r.otherGrantId === newRequest.otherGrantId && usesGrant(r.status) && !isExpiredPending(r);
    })) throw new DuplicateLeaveSubmissionError("You have already applied for this leave type. Ask your HOD to enable it again.");
    tx.set(guardRef, { collegeId, uid, lastRequestId: requestRef.id, updatedAt: new Date() });
    tx.set(requestRef, newRequest);
  });
  return requestRef.id;
}
