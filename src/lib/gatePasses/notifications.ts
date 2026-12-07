import type { Firestore } from "firebase-admin/firestore";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import type { Notifier } from "./ports";
import type { GatePass, GatePassAction, GatePassCapacity } from "./types";

// In-app notifications through lib/notify.ts. Best effort by contract: notify() swallows
// its own write errors, and the service wraps these calls, so nothing here can undo a decision.

const approverLink = (capacity: GatePassCapacity) => (capacity === "HOD" ? "/hod/gate-passes" : "/panel/gate-passes");
const studentLink = (pass: GatePass) => `/student/gate-pass/${pass.id}`;
const when = (p: GatePass) => `${dmy(p.passDate)}, ${p.fromTime} to ${p.toTime}`;

const OUTCOME: Record<GatePassAction, { type: string; title: string; verb: (p: GatePass) => string }> = {
  APPROVE: { type: "GATE_PASS_APPROVED", title: "Gate Pass Approved", verb: (p) => `approved${p.decidedBy ? ` by ${p.decidedBy.name}` : ""}${p.passNumber ? ` (${p.passNumber})` : ""}` },
  REJECT: { type: "GATE_PASS_REJECTED", title: "Gate Pass Rejected", verb: (p) => `rejected${p.remark ? `: ${p.remark}` : ""}` },
  CANCEL: { type: "GATE_PASS_CANCELLED", title: "Gate Pass Cancelled", verb: () => "cancelled" },
  REVOKE: { type: "GATE_PASS_REVOKED", title: "Gate Pass Revoked", verb: (p) => `revoked${p.remark ? `: ${p.remark}` : ""}` },
};

export function createNotifier(db: Firestore): Notifier {
  return {
    async passRaised(pass, recipients) {
      for (const r of recipients) {
        await notify(db, pass.collegeId, r.uid, "GATE_PASS_PENDING", "Gate Pass Request Awaiting Your Decision",
          `${pass.studentName} (${pass.rollNumber}), ${pass.department} - ${when(pass)}.`, approverLink(r.capacity));
      }
    },
    async passDecided(pass, action) {
      const o = OUTCOME[action];
      await notify(db, pass.collegeId, pass.studentUid, o.type, o.title, `Your gate pass for ${when(pass)} was ${o.verb(pass)}.`, studentLink(pass));
    },
  };
}
