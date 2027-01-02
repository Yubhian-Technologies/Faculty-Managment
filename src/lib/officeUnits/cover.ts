// Leave cover for office-unit work: while a leave is approved and running, the colleague named on it ("Covered By", or
// the person handed the role) does the absent person's unit work - their library desk modules and, if they head the
// unit or decide its requests, those tools too. Nothing is stored: it is read from the leave request, so cancelling or
// ending the leave ends the access. It does not chain (the cover of a cover gets nothing of the first person's).

import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import type { LeaveRequest } from "@/types/leave";

const dayOf = (v: unknown) => (v && typeof (v as { toDate?: () => Date }).toDate === "function" ? istDateKey((v as { toDate: () => Date }).toDate()) : "");

/** Whose work this login covers today. */
export async function coveredUids(db: Firestore, collegeId: string, uid: string, today: string = istDateKey()): Promise<string[]> {
  const requests = db.collection("colleges").doc(collegeId).collection("leaveRequests");
  // Two equality filters each, so no composite index.
  const [named, handedRole] = await Promise.all([
    requests.where("handoverToUid", "==", uid).where("status", "==", "APPROVED").get(),
    requests.where("roleHandoverToUid", "==", uid).where("status", "==", "APPROVED").get(),
  ]);
  const out = new Set<string>();
  for (const d of named.docs) {
    const r = d.data() as Partial<LeaveRequest>;
    const declined = r.adjustmentRequests?.some((a) => a.kind === "HANDOVER" && a.assigneeUid === uid && a.status === "DECLINED");
    const from = dayOf(r.fromDate);
    const to = dayOf(r.toDate);
    if (r.uid && !declined && from && from <= today && today <= to) out.add(r.uid);
  }
  for (const d of handedRole.docs) {
    const r = d.data() as Partial<LeaveRequest>;
    if (r.uid && r.roleHandoverFrom && r.roleHandoverTo && r.roleHandoverFrom <= today && today <= r.roleHandoverTo) out.add(r.uid);
  }
  out.delete(uid);
  return Array.from(out);
}
