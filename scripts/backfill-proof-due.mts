/**
 * Gives the proof-after-event permissions approved BEFORE the due date feature a deadline and puts them in the reminder sweep.
 * Only requests whose proof is still open (approved, proof Pending / Returned / Submitted) are touched. Pending / Returned ones get
 * a due date of 7 days after their last covered day, but never earlier than 7 days from today (so nobody is "overdue" on day one);
 * `payload.proofOpen` is set so the sweep finds them. Newer requests already carry both.
 *
 *   npx tsx --env-file=.env scripts/backfill-proof-due.mts             -> DRY RUN (lists, writes nothing)
 *   npx tsx --env-file=.env scripts/backfill-proof-due.mts --apply     -> writes
 *   options: --college=<collegeId>
 *
 * Safe to repeat (a request that already has `proofOpen` is skipped). Backup of each changed request's payload fields in backups/.
 */
import { getAdminDb } from "../src/lib/firebase/admin";
import { istDateKey } from "../src/lib/attendance/istTime";
import { proofDueDateOf, shiftDate } from "../src/lib/studentPermissions/rules";
import { PERMISSION_KIND, DEFAULT_PROOF_DUE, type PermissionPayload } from "../src/lib/studentPermissions/types";
import { writeBackup } from "./lib/scriptKit.mjs";

const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--college="))?.slice(10);
const db = getAdminDb();
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");
console.log(`Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}\n`);

const today = istDateKey();
const colleges = only ? [only] : (await db.collection("colleges").select().get()).docs.map((d) => d.id);
const backup: unknown[] = [];
let touched = 0;
for (const collegeId of colleges) {
  const snap = await db.collection("colleges").doc(collegeId).collection("approvalRequests")
    .where("kind", "==", PERMISSION_KIND).where("status", "==", "APPROVED").where("payload.proofLater", "==", true).get();
  for (const doc of snap.docs) {
    const p = (doc.data() as { payload: PermissionPayload }).payload;
    const st = p.afterProof?.status;
    if (!(st === "PENDING" || st === "RETURNED" || st === "SUBMITTED")) continue;
    const waiting = st !== "SUBMITTED";
    const days = (p.proofDue ?? DEFAULT_PROOF_DUE).days;
    const computed = proofDueDateOf(p.coverageDates, days);
    // Already in the sweep: only a waiting proof that lost its due date (an upload used to erase it) still needs one.
    if (p.proofOpen !== undefined && !(p.proofOpen && waiting && !p.afterProof?.dueDate && computed)) continue;
    const dueDate = waiting && computed ? (computed < shiftDate(today, 7) ? shiftDate(today, 7) : computed) : undefined;
    touched++;
    console.log(`${collegeId}/${doc.id}  proof ${st}  due ${dueDate ?? "-"}`);
    backup.push({ collegeId, id: doc.id, before: { proofOpen: p.proofOpen ?? null, dueDate: p.afterProof?.dueDate ?? null } });
    if (apply) await doc.ref.update({ "payload.proofOpen": true, ...(dueDate && !p.afterProof?.dueDate ? { "payload.afterProof.dueDate": dueDate } : {}) });
  }
}
console.log(`\n${touched} request(s) ${apply ? "updated" : "would be updated"}.`);
if (apply && backup.length) console.log("Backup:", writeBackup("proof-due-backfill", backup as never));
