// Stamps departmentId on faculty and supporting staff records that only carry the department text. Every college.
//
//   node scripts/backfill-person-department-ids.mjs            dry run
//   node scripts/backfill-person-department-ids.mjs --apply    writes departmentId only
//
// The text must match exactly one department (name, else code; case and spacing ignored); anything else is
// reported and left alone. A record that already has a departmentId is never touched.
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply } = parseArgs();
banner(apply);

const nameKey = (raw) => String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const codeKey = (raw) => String(raw ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();

const changes = [];
for (const college of await db.collection("colleges").listDocuments()) {
  const departments = (await college.collection("departments").select("name", "code").get()).docs;
  for (const collection of ["facultyMembers", "supportingStaff"]) {
    const snap = await college.collection(collection).select("department", "departmentId").get();
    for (const d of snap.docs) {
      const text = String(d.get("department") ?? "").trim();
      if (!text || d.get("departmentId")) continue;
      let hits = departments.filter((x) => nameKey(x.get("name")) === nameKey(text));
      if (hits.length === 0) hits = departments.filter((x) => codeKey(x.get("code")) === codeKey(text));
      if (hits.length !== 1) { console.log(`  PROBLEM: ${d.ref.path} "${text}": ${hits.length ? "matches several departments" : "no such department"}`); continue; }
      changes.push({ ref: d.ref, departmentId: hits[0].id, department: text });
    }
  }
}
console.log(`Records to stamp: ${changes.length}`);

if (!apply || changes.length === 0) {
  console.log(apply ? "Nothing to write." : "Dry run - nothing written.");
  process.exit(0);
}
const file = writeBackup("person-department-ids", changes.map((c) => ({ path: c.ref.path, departmentId: c.departmentId, department: c.department })));
const writer = db.bulkWriter();
for (const c of changes) void writer.update(c.ref, { departmentId: c.departmentId });
await writer.close();
console.log(`Stamped ${changes.length} records. List: ${file}`);
