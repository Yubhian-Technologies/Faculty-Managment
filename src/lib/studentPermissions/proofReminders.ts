import { FieldPath, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { approversOf, requesterLink, summary } from "./notifications";
import { shiftDate } from "./rules";
import { PERMISSION_KIND, type PermissionPayload, type PermissionRequest } from "./types";

// Reminders for proof-after-event permissions. A permission whose proof is still to come stays On Duty (counted as attended),
// so the person must be nudged, and the HOD told once the deadline has passed with nothing uploaded:
//   - the requester: once when the deadline is within 2 days ("soon"), once ON the day ("due"), once after it ("overdue");
//   - the HOD (whoever answers the request's HOD level): once, after the deadline ("overdue").
// Switched off per type with `proofDue.remind = false` (the due date itself stays). Never rejects anything - the HOD decides.
//
// Cheap by design: ONE equality query per college (`payload.proofOpen`, true only between approval and the proof's decision),
// then every notification is claimed by creating `permissionReminders/{request}_{kind}` - a second sweep (or a retry) finds the
// claim already there and sends nothing, with no write to the request itself.

type Kind = "soon" | "due" | "overdue" | "effect";

export async function claim(db: Firestore, collegeId: string, id: string, kind: Kind, today: string): Promise<boolean> {
  try {
    await db.collection("colleges").doc(collegeId).collection("permissionReminders").doc(`${id}_${kind}`).create({ requestId: id, kind, sentOn: today, at: new Date() });
    return true;
  } catch (err) {
    const code = (err as { code?: number | string }).code;
    if (code === 6 || code === "already-exists") return false;
    throw err;
  }
}

/** Which reminder the requester is owed today, if any (the HOD's is the "overdue" one). Pure. */
export function reminderDue(dueDate: string, today: string): Exclude<Kind, "effect"> | null {
  if (today > dueDate) return "overdue";
  if (today === dueDate) return "due";
  return today >= shiftDate(dueDate, -2) ? "soon" : null;
}

const REMINDER_PAGE = 200;

export async function sendProofReminders(db: Firestore, collegeId: string, today: string = istDateKey()): Promise<number> {
  const base = db.collection("colleges").doc(collegeId).collection("approvalRequests")
    .where("kind", "==", PERMISSION_KIND).where("status", "==", "APPROVED").where("payload.proofOpen", "==", true);
  let sent = 0;
  // A page at a time (ordered by document id, which needs no extra index), so a college with many open proofs is never one huge read.
  let last: QueryDocumentSnapshot | undefined;
  for (;;) {
    const snap = await (last ? base.orderBy(FieldPath.documentId()).startAfter(last) : base.orderBy(FieldPath.documentId())).limit(REMINDER_PAGE).get();
    if (snap.empty) break;
  for (const doc of snap.docs) {
    const req = { id: doc.id, ...(doc.data() as Omit<PermissionRequest, "id">) } as PermissionRequest;
    const p = req.payload as PermissionPayload;
    const due = p.afterProof?.dueDate;
    const waiting = p.afterProof?.status === "PENDING" || p.afterProof?.status === "RETURNED";
    if (!due || !waiting || p.proofDue?.remind === false) continue;
    const kind = reminderDue(due, today);
    if (!kind || !(await claim(db, collegeId, req.id, kind, today))) continue;
    const returned = p.afterProof?.status === "RETURNED";
    const what = returned ? "upload your corrected proof" : "upload your proof";
    const message = kind === "overdue"
      ? `${summary(p)}: the proof was due on ${dmy(due)} and has not been received. Upload it now; until it is decided the periods stay On Duty.`
      : kind === "due"
        ? `${summary(p)}: ${what} today (${dmy(due)}).`
        : `${summary(p)}: ${what} by ${dmy(due)}.`;
    await notify(db, collegeId, req.requesterUid, "STUDENT_PERMISSION_PROOF_DUE", kind === "overdue" ? "Permission proof is overdue" : "Upload your permission proof", message, requesterLink(req.requesterType));
    sent += 1;
    if (kind === "overdue") {
      const hodMessage = `${req.requesterName}: ${summary(p)} - the proof was due on ${dmy(due)} and has not been received. Reject the proof to mark the periods Absent, or revoke the permission.`;
      for (const uid of await approversOf(db, collegeId, "HOD", req)) {
        if (uid === req.requesterUid) continue;
        await notify(db, collegeId, uid, "STUDENT_PERMISSION_PROOF_OVERDUE", "Permission proof overdue", hodMessage, "/hod/student-permissions");
        sent += 1;
      }
    }
  }
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < REMINDER_PAGE) break;
  }
  return sent;
}
