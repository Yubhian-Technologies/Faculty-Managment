/**
 * Repairs Honors / Minor attendance marked before student permissions reached those sessions
 * (lib/studentPermissions/repairProgramme.ts says exactly what is changed). Class attendance is not touched.
 *
 *   npx tsx --env-file=.env scripts/repair-programme-on-duty.mts             -> DRY RUN (lists, writes nothing)
 *   npx tsx --env-file=.env scripts/repair-programme-on-duty.mts --apply     -> writes
 *   options: --college=<collegeId>
 *
 * Safe to repeat: a second run lists nothing. The entries of each changed session are backed up in backups/.
 */
import { getAdminDb } from "../src/lib/firebase/admin";
import { repairProgrammeSessions } from "../src/lib/studentPermissions/repairProgramme";
import { writeBackup } from "./lib/scriptKit.mjs";

const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--college="))?.slice(10);
const db = getAdminDb();
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");
console.log(`Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}\n`);

const colleges = only ? [only] : (await db.collection("colleges").select().get()).docs.map((d) => d.id);
const backup: unknown[] = [];
for (const collegeId of colleges) {
  // The backup is written from a dry pass first, so it exists even if the writing pass stops half-way.
  const found = await repairProgrammeSessions(db, collegeId, { apply: false });
  for (const r of found) {
    console.log(`${collegeId}/${r.sessionId}  ${r.date}  ${r.changes.map((c) => `${c.studentId}: ${c.from ?? "-"} -> ${c.to ?? "-"}`).join(", ")}`);
    backup.push({ collegeId, sessionId: r.sessionId, date: r.date, entries: r.before });
  }
}
console.log(`\n${backup.length} session(s) ${apply ? "to update" : "would be updated"}.`);
if (apply && backup.length) {
  console.log("Backup:", writeBackup("programme-on-duty-repair", backup as never));
  for (const collegeId of colleges) await repairProgrammeSessions(db, collegeId, { apply: true });
  console.log("Done.");
}
