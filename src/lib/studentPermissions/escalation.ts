import type { Firestore } from "firebase-admin/firestore";
import { alertFailedEffects } from "./effectAlerts";
import { sendProofReminders } from "./proofReminders";
import { engine } from "./wiring";

// The scheduled sweep behind "no answer within the set hours -> goes to the next level". Built to be cheap:
//   - colleges are listed by id only (no document bodies);
//   - per college ONE single-field range query (escalateAt <= now) returns only requests that are really overdue, and
//     ONE equality query picks up approved requests whose attendance update failed earlier - both are auto-indexed;
//   - a college with nothing overdue costs two empty queries and no document reads or writes;
//   - an update that is still failing after the retry is reported to the HOD once (effectAlerts.ts);
//   - proof reminders (proofReminders.ts) are one more equality query per college and send nothing twice;
//   - every move is its own transaction that re-checks the request is still pending and still overdue, so running the
//     sweep twice, or at the moment someone decides, can never double-move or undo a decision.

const COLLEGE_CONCURRENCY = 4;

export interface EscalationReport { colleges: number; escalated: number; effectsRetried: number; effectAlerts: number; remindersSent: number; failedColleges: string[] }

export async function runPermissionEscalation(db: Firestore): Promise<EscalationReport> {
  const report: EscalationReport = { colleges: 0, escalated: 0, effectsRetried: 0, effectAlerts: 0, remindersSent: 0, failedColleges: [] };
  const colleges = await db.collection("colleges").select().get();
  const eng = engine(db);
  const one = async (collegeId: string) => {
    report.colleges += 1;
    const ctx = { db, collegeId, actorRoles: [] as string[] };
    try {
      // Await first, then add: `report.x += await ...` reads the total before waiting, so colleges running side by side
      // would overwrite each other's counts.
      const moved = await eng.escalateOverdue(ctx, { collegeId });
      report.escalated += moved.length;
      const retried = await eng.retryFailedEffects(ctx, { collegeId });
      report.effectsRetried += retried;
      const alerted = await alertFailedEffects(db, collegeId);
      report.effectAlerts += alerted;
      const reminded = await sendProofReminders(db, collegeId);
      report.remindersSent += reminded;
    } catch (err) {
      console.error("[permission-escalation]", collegeId, err);
      report.failedColleges.push(collegeId);
    }
  };
  // A few colleges at a time: one slow college no longer holds up the rest, and a failure in one never stops another.
  const queue = colleges.docs.map((d) => d.id);
  await Promise.all(Array.from({ length: Math.min(COLLEGE_CONCURRENCY, queue.length) }, async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) await one(id);
  }));
  return report;
}

