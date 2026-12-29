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

type Decision = Exclude<GatePassAction, "CANCEL">;
const OUTCOME: Record<Decision, { type: string; title: string; verb: (p: GatePass) => string }> = {
  APPROVE: { type: "GATE_PASS_APPROVED", title: "Gate Pass Approved", verb: (p) => `approved${p.decidedBy ? ` by ${p.decidedBy.name}` : ""}${p.passNumber ? ` (${p.passNumber})` : ""}` },
  REJECT: { type: "GATE_PASS_REJECTED", title: "Gate Pass Rejected", verb: (p) => `rejected${p.remark ? `: ${p.remark}` : ""}` },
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
    async passWithdrawn(pass, recipients) {
      const what = pass.passNumber ? `withdrew the approved gate pass ${pass.passNumber}` : "cancelled the gate pass request";
      for (const r of recipients) {
        await notify(db, pass.collegeId, r.uid, "GATE_PASS_CANCELLED", "Gate Pass Withdrawn",
          `${pass.studentName} (${pass.rollNumber}), ${pass.department} ${what} for ${when(pass)}.`, approverLink(r.capacity));
      }
    },
    async passRetimed(pass) {
      await notify(db, pass.collegeId, pass.studentUid, "GATE_PASS_UPDATED", "Gate Pass Times Changed",
        `The class timings changed. Your gate pass ${pass.status === "APPROVED" ? "" : "request "}is now for ${when(pass)}.`, studentLink(pass));
    },
    async passExpired(pass) {
      await notify(db, pass.collegeId, pass.studentUid, "GATE_PASS_EXPIRED", "Gate Pass Request Expired",
        `Your gate pass request for ${when(pass)} was not decided in time. You can raise a new one for periods that have not started.`, "/student/gate-pass");
    },
  };
}
