// Creates the global Mobile No claim (staffMobileKeys/{10 digits}) for every Supporting Staff record saved before
// the claims existed, so those staff can sign in with their Mobile No and their numbers count in the uniqueness
// check (src/lib/supportingStaff/staffMobile.ts). Every college.
//
//   node scripts/backfill-staff-mobile-keys.mjs            dry run: what it would create + problems found
//   node scripts/backfill-staff-mobile-keys.mjs --apply    creates the missing claims
//
// Never changes a staff record and never overwrites an existing claim (create() only). A number shared by two or
// more staff records is reported and left unclaimed - fix those records first (Edit Staff), then run it again.
// Blank / invalid numbers are reported. Backup = the list of claims it created (backups/), so they can be removed.
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply } = parseArgs();
banner(apply);

const VALID = /^[6-9]\d{9}$/;
const norm = (raw) => {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
};
const mask = (m) => `${m.slice(0, 2)}xxxxxx${m.slice(8)}`;

const byMobile = new Map(); // mobile -> [{ collegeId, staffId, name }]
const problems = [];
for (const college of (await db.collection("colleges").get()).docs) {
  const snap = await college.ref.collection("supportingStaff").get();
  for (const d of snap.docs) {
    const name = String(d.get("legalName") ?? d.get("nameAsPerPan") ?? "").trim() || "(no name)";
    const raw = d.get("mobileNo");
    const m = norm(raw);
    if (!String(raw ?? "").trim()) { problems.push(`${college.id}/${d.id} ${name}: no Mobile No`); continue; }
    if (!VALID.test(m)) { problems.push(`${college.id}/${d.id} ${name}: Mobile No is not a valid 10-digit number`); continue; }
    const list = byMobile.get(m) ?? [];
    list.push({ collegeId: college.id, staffId: d.id, name });
    byMobile.set(m, list);
  }
}

const toCreate = [];
let alreadyClaimed = 0;
for (const [mobile, holders] of byMobile) {
  if (holders.length > 1) {
    problems.push(`Mobile No ${mask(mobile)} is shared by ${holders.length} staff: ${holders.map((h) => `${h.collegeId}/${h.staffId} ${h.name}`).join(" | ")} - not claimed`);
    continue;
  }
  const ref = db.collection("staffMobileKeys").doc(mobile);
  const existing = await ref.get();
  if (existing.exists) {
    const same = existing.get("staffId") === holders[0].staffId && existing.get("collegeId") === holders[0].collegeId;
    if (same) alreadyClaimed++;
    else problems.push(`Mobile No ${mask(mobile)}: a claim exists for another record (${existing.get("collegeId")}/${existing.get("staffId")}) - left alone`);
    continue;
  }
  toCreate.push({ mobile, ...holders[0] });
}

console.log(`Staff numbers found: ${byMobile.size}; already claimed: ${alreadyClaimed}; claims to create: ${toCreate.length}`);
for (const p of problems) console.log("  PROBLEM:", p);

if (!apply || toCreate.length === 0) {
  console.log(apply ? "Nothing to create." : "Dry run - nothing written.");
  process.exit(0);
}

const created = [];
for (const c of toCreate) {
  try {
    await db.collection("staffMobileKeys").doc(c.mobile).create({ staffId: c.staffId, collegeId: c.collegeId, reservedAt: new Date() });
    created.push({ id: c.mobile, staffId: c.staffId, collegeId: c.collegeId });
  } catch (err) {
    console.log(`  skipped ${mask(c.mobile)}: ${err?.code === 6 ? "a claim appeared meanwhile" : err?.message ?? err}`);
  }
}
const file = writeBackup("staff-mobile-keys-created", created);
console.log(`Created ${created.length} claims. List of created claim ids: ${file}`);
