// Gives every publication its duplicate-lookup keys (identityKey, doiKey - see src/lib/publications/identityKeys.ts and
// .claude/rules/publication-duplicate-index.md). NOT RUN BY ANYONE YET: it needs the owner's explicit approval.
//
//   node scripts/backfill-publication-keys.mjs --colleges=<id>,<id>            DRY RUN (default): reads, writes NOTHING
//   node scripts/backfill-publication-keys.mjs --colleges=<id>,<id> --check    same, exit code 1 when any record is not right
//   node scripts/backfill-publication-keys.mjs --colleges=<id>,<id> --apply --confirm=<project id> --i-understand-this-writes-production-data
//   node scripts/backfill-publication-keys.mjs --revert=backups/publication-keys-backup-<time>.json --apply --confirm=<project id> --i-understand-this-writes-production-data
//
// Safety, in order:
//  - --colleges is REQUIRED: it never runs on "every college" by default.
//  - The dry run lists, per college, how many records are right already, how many would be written, and a sample.
//  - --apply first saves a lossless JSON backup (backups/, git-ignored) of EVERY document it is about to touch, in full.
//    If the backup cannot be written, nothing is written.
//  - It writes ONLY the two key fields, and only on a record where they differ (update(), never set()). It never touches
//    updatedAt or any other field, so nothing anyone sees on a record changes.
//  - Each write is guarded by the record's update time as READ: a record edited in the meantime is skipped and reported,
//    never overwritten with a key worked out from its old content. Run again to pick those up.
//  - Idempotent: a second run finds nothing to do. After writing it re-reads and re-plans; anything left is reported.
//  - --revert puts the key fields back exactly as the backup holds them.
//  - It uses the app's own key functions (through scripts/lib/tsAlias.mjs), so the stored keys are exactly the rule's.
import "./lib/tsAlias.mjs";
import { readFileSync } from "node:fs";
import { FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";
import { encode } from "./lib/dumpCodec.mjs";

const { planKeyBackfill, backfillPayload, revertPayload, applyKeyChanges } = await import("../src/lib/publications/keyBackfill.ts");

const { apply, opt, flag } = parseArgs();
const die = (m) => { console.error(`\nABORT: ${m}`); process.exit(2); };
const CHUNK = 400;

const revertFile = opt("revert");
const colleges = (opt("colleges") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!revertFile && colleges.length === 0) die("--colleges=<id>,<id> is required (this script never runs on every college by default).");

const { db } = init();
const PROJECT = process.env.FIREBASE_ADMIN_PROJECT_ID;
const confirmed = () => {
  if (opt("confirm") !== PROJECT || !flag("i-understand-this-writes-production-data")) {
    die(`--apply needs --confirm=${PROJECT} and --i-understand-this-writes-production-data.`);
  }
};
const publicationsOf = (collegeId) => db.collection("colleges").doc(collegeId).collection("publications");

// items: [{ collegeId, id, payload, lastUpdateTime? }]. Each write is refused if the record changed since it was read
// (a record someone edited meanwhile is skipped and reported, never overwritten with a key from its old content).
async function writeAll(items) {
  const result = await applyKeyChanges({ batch: () => db.batch(), refOf: (collegeId, id) => publicationsOf(collegeId).doc(id) }, items, CHUNK);
  for (const s of result.skipped) console.log(`  SKIPPED ${s.collegeId}/${s.id} (changed since it was read, or refused): ${s.reason}`);
  return result;
}

if (revertFile) {
  const backup = JSON.parse(readFileSync(revertFile, "utf8"));
  const items = [];
  for (const [collegeId, c] of Object.entries(backup.colleges ?? {})) {
    for (const change of c.changes ?? []) items.push({ collegeId, id: change.id, payload: revertPayload(change, FieldValue.delete()) });
  }
  console.log(`Revert from ${revertFile}: ${items.length} records.`);
  if (!apply) { console.log("DRY RUN - nothing written. Add --apply with the confirmation flags to put the key fields back."); process.exit(0); }
  confirmed();
  const reverted = await writeAll(items.filter((i) => Object.keys(i.payload).length > 0));
  console.log(`Reverted ${reverted.written}; skipped ${reverted.skipped.length}.`);
  process.exit(0);
}

const plans = {};
let pending = 0;
for (const collegeId of colleges) {
  const snap = await publicationsOf(collegeId).get();
  const docs = snap.docs.map((d) => ({ id: d.id, data: d.data(), updateTime: d.updateTime }));
  const plan = planKeyBackfill(docs);
  plans[collegeId] = { plan, docs };
  pending += plan.changes.length;
  console.log(`\n${collegeId}: ${plan.total} publications | already right ${plan.unchanged} (of which no key to store ${plan.withoutKeys}) | to write ${plan.changes.length}`);
  for (const c of plan.changes.slice(0, 5)) console.log(`  ${c.id}: identityKey ${c.before.identityKey ?? "-"} -> ${c.after.identityKey ?? "-"} | doiKey ${c.before.doiKey ?? "-"} -> ${c.after.doiKey ?? "-"}`);
}

if (!apply) {
  console.log(`\nDRY RUN - nothing written (${pending} record(s) would be written).`);
  process.exit(flag("check") && pending > 0 ? 1 : 0);
}
confirmed();
if (pending === 0) { console.log("\nNothing to do."); process.exit(0); }

// 1. Backup of every document about to be touched, in full and lossless - before the first write.
const backup = { generatedAt: new Date().toISOString(), project: PROJECT, colleges: {} };
for (const [collegeId, { plan, docs }] of Object.entries(plans)) {
  const touched = new Set(plan.changes.map((c) => c.id));
  backup.colleges[collegeId] = { changes: plan.changes, documents: docs.filter((d) => touched.has(d.id)).map((d) => ({ id: d.id, data: encode(d.data) })) };
}
const backupFile = writeBackup("publication-keys-backup", backup);
console.log(`\nBackup written: ${backupFile}`);

// 2. The writes: only the key fields that differ.
const items = [];
for (const [collegeId, { plan, docs }] of Object.entries(plans)) {
  const readAt = new Map(docs.map((d) => [d.id, d.updateTime])); // a HashMap: when each record was read
  for (const change of plan.changes) items.push({ collegeId, id: change.id, payload: backfillPayload(change, FieldValue.delete()), lastUpdateTime: readAt.get(change.id) });
}
const written = await writeAll(items);
console.log(`Written: ${written.written} record(s); skipped because they changed meanwhile: ${written.skipped.length}.`);

// 3. Verify: re-read and re-plan. Anything left is reported and fails the run.
let left = 0;
for (const collegeId of Object.keys(plans)) {
  const snap = await publicationsOf(collegeId).get();
  left += planKeyBackfill(snap.docs.map((d) => ({ id: d.id, data: d.data() }))).changes.length;
}
console.log(left === 0 ? "Verified: every record now carries the right keys." : `ATTENTION: ${left} record(s) still differ. Run again, or restore from the backup with --revert.`);
process.exit(left === 0 ? 0 : 1);
