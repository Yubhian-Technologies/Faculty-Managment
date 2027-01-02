import type { Firestore } from "firebase-admin/firestore";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { decideFinalStageLeave } from "@/lib/leave/decideFinalStage";
import { leadershipPostOf } from "@/lib/roles/leadershipPosts";
import type { LeaveRequest } from "@/types/leave";

const WAITING = ["PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"];

/**
 * Approves a request the moment it would reach an approver, when its owner holds a leadership post
 * (lib/roles/leadershipPosts.ts) or the college's post rules say so (lib/leave/postRouting.ts). "Other" requests stay with an approver: someone has to mark them paid or unpaid.
 * False = not approved, so the caller tells the approver as usual (a failure here never loses the request).
 */
export async function autoApproveLeadershipLeave(db: Firestore, collegeId: string, id: string): Promise<boolean> {
  try {
    const snap = await REQUESTS_COL(collegeId, db).doc(id).get();
    if (!snap.exists) return false;
    const req = { id, ...snap.data() } as LeaveRequest;
    if (!WAITING.includes(req.status) || req.isOtherRequest || req.approverPost || req.forwardTo || req.forwardAction) return false;
    const postTitle = req.autoApproval ?? await leadershipPostOf(db, collegeId, req.uid);
    if (!postTitle) return false;
    await decideFinalStageLeave({ db, collegeId, id, req, action: "APPROVE", decidedByUid: req.uid, decider: "AUTO", postTitle });
    return true;
  } catch (err) {
    console.error("[autoApproveLeadershipLeave]", err);
    return false;
  }
}
