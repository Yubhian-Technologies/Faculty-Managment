// Gives every student one spelling of their admission type (src/lib/students/admissionType.ts).
//   node --env-file=.env scripts/normalise-admission-types.mjs --college=<id>           # dry run: totals only
//   node --env-file=.env scripts/normalise-admission-types.mjs --college=<id> --apply   # writes a backup file, then updates
import { writeFileSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { admissionTypeOf } from "../src/lib/students/admissionType.ts";

const collegeId = process.argv.find((a) => a.startsWith("--college="))?.slice(10);
const apply = process.argv.includes("--apply");
if (!collegeId) { console.error("Give --college=<id>."); process.exit(1); }

initializeApp({ credential: cert({
  projectId: process.env.FIREBASE_ADMIN_PROJECT_ID, clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/^["']|["']$/g, "").replace(/\\n/g, "\n"),
}) });
const db = getFirestore();
const college = db.collection("colleges").doc(collegeId);
const snap = await college.collection("students").select("admissionType").get();
const changes = snap.docs.flatMap((d) => {
  const before = String(d.get("admissionType") ?? "");
  const after = admissionTypeOf(before);
  return after && after !== before ? [{ ref: d.ref, id: d.id, before, after }] : [];
});
const totals = {};
for (const c of changes) totals[`${c.before} -> ${c.after}`] = (totals[`${c.before} -> ${c.after}`] ?? 0) + 1;
console.log(`${snap.size} students, ${changes.length} to change`, totals);
// Fees map each spelling to a category; a renamed one must still be covered.
console.log("Fee category mapping:", (await college.collection("feeSettings").doc("config").get()).data()?.categoryOf ?? "none saved");

if (apply && changes.length) {
  const backup = `admission-types-backup-${collegeId}-${Date.now()}.json`;
  writeFileSync(backup, JSON.stringify(changes.map(({ id, before, after }) => ({ id, before, after }))));
  for (let i = 0; i < changes.length; i += 400) {
    const batch = db.batch();
    for (const c of changes.slice(i, i + 400)) batch.update(c.ref, { admissionType: c.after });
    await batch.commit();
  }
  console.log(`Updated ${changes.length}. Backup: ${backup}`);
} else if (!apply) console.log("Dry run - nothing written. Add --apply to update.");
