/**
 * Undoes a scripts/merge-subjects.mjs run from its backup file (backups/merge-subjects-<college>-*.json):
 * puts every backed-up document back exactly as it was and deletes the documents the merge created.
 * DRY RUN by default; --apply writes. Never touches anything that is not in the backup.
 *
 * Usage: node scripts/restore-subject-merge.mjs --college=<id> --file=<backup.json> [--apply]
 * Note: records saved AFTER the merge that point at the kept subject stay on the kept subject
 * (the restore does not know about them) - restore only soon after a merge, or re-run the audit.
 */
import { readFileSync } from "node:fs";
import { Timestamp } from "firebase-admin/firestore";
import { init, parseArgs, banner } from "./lib/scriptKit.mjs";

const { apply, opt } = parseArgs();
const { db } = init();
banner(apply);
const collegeId = opt("college"), file = opt("file");
if (!collegeId || !file) { console.error("Need --college=<id> and --file=<backup.json>"); process.exit(1); }

const backup = JSON.parse(readFileSync(file, "utf8"));
const created = backup.__created ?? [];
delete backup.__created;
// JSON turned Firestore Timestamps into { _seconds, _nanoseconds } - put them back.
const revive = (v) => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === "object") {
    if (typeof v._seconds === "number" && typeof v._nanoseconds === "number" && Object.keys(v).length === 2) return new Timestamp(v._seconds, v._nanoseconds);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
  }
  return v;
};

const paths = Object.keys(backup);
console.log(`${paths.length} document(s) to put back, ${created.length} created document(s) to remove`);
for (const p of paths.slice(0, 15)) console.log("  restore", p);
if (paths.length > 15) console.log(`  ... and ${paths.length - 15} more`);
for (const p of created) console.log("  remove ", p);
if (!paths.every((p) => p.startsWith(`colleges/${collegeId}/`)) || !created.every((p) => p.startsWith(`colleges/${collegeId}/`))) { console.error("Backup holds documents outside this college - refusing."); process.exit(1); }
if (!apply) { console.log("\nDry run only - add --apply to restore."); process.exit(0); }

const ops = [...paths.map((p) => ({ t: "s", ref: db.doc(p), data: revive(backup[p]) })), ...created.map((p) => ({ t: "d", ref: db.doc(p) }))];
for (let i = 0; i < ops.length; i += 400) {
  const batch = db.batch();
  for (const o of ops.slice(i, i + 400)) o.t === "s" ? batch.set(o.ref, o.data) : batch.delete(o.ref);
  await batch.commit();
}
console.log("Restored.");
