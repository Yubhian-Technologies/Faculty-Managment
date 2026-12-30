// Creates the missing Employee ID claims (employeeIdKeys) for faculty and supporting staff saved before every
// writer took one. Every college.
//
//   node scripts/backfill-employee-id-keys.mjs            dry run: what it would create + problems found
//   node scripts/backfill-employee-id-keys.mjs --apply    creates the missing claims
//
// Never changes a record and never overwrites a claim (create() only). A shared ID is reported and left
// unclaimed (see audit-duplicate-employee-ids.mjs). Backup = the list of claims it created (backups/).
import { createHash } from "node:crypto";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";
import { employeeIdGroups, describe, normalizeEmployeeId } from "./lib/employeeIdGroups.mjs";

const { db } = init();
const { apply } = parseArgs();
banner(apply);

// Must match hash() in src/lib/firestore/employeeIdKeys.ts.
const hash = (id) => createHash("sha256").update(normalizeEmployeeId(id)).digest("hex").slice(0, 40);

const { byCollege, facultyEverywhere } = await employeeIdGroups(db);
const wanted = [];
for (const holders of byCollege.values()) {
  const h = holders[0];
  if (holders.length > 1) { console.log(`  PROBLEM: ${h.employeeId} is shared: ${holders.map(describe).join(" | ")}`); continue; }
  wanted.push({ ref: db.collection("colleges").doc(h.collegeId).collection("employeeIdKeys").doc(hash(h.employeeId)), holder: h });
}
for (const holders of facultyEverywhere.values()) {
  const h = holders[0];
  if (holders.length > 1) { console.log(`  PROBLEM: ${h.employeeId} is on several faculty records: ${holders.map(describe).join(" | ")}`); continue; }
  wanted.push({ ref: db.collection("employeeIdKeys").doc(`f_${hash(h.employeeId)}`), holder: h });
}

const toCreate = [];
let claimed = 0;
for (const w of wanted) {
  const existing = await w.ref.get();
  if (!existing.exists) { toCreate.push(w); continue; }
  if (existing.get("ownerId") === w.holder.id) claimed++;
  else console.log(`  PROBLEM: ${w.holder.employeeId} of ${describe(w.holder)} is claimed by ${existing.get("collegeId")}/${existing.get("ownerId")} - left alone`);
}
console.log(`Claims wanted: ${wanted.length}; already there: ${claimed}; to create: ${toCreate.length}`);

if (!apply || toCreate.length === 0) {
  console.log(apply ? "Nothing to create." : "Dry run - nothing written.");
  process.exit(0);
}

const created = [];
for (const { ref, holder } of toCreate) {
  try {
    await ref.create({ collegeId: holder.collegeId, ownerCollection: holder.collection, ownerId: holder.id, reservedAt: new Date() });
    created.push({ path: ref.path, ownerId: holder.id });
  } catch (err) {
    console.log(`  skipped ${ref.path}: ${err?.code === 6 ? "a claim appeared meanwhile" : err?.message ?? err}`);
  }
}
const file = writeBackup("employee-id-keys-created", created);
console.log(`Created ${created.length} claims. List of created claim paths: ${file}`);
