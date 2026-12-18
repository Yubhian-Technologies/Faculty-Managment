// Makes the faculty of "Computer Science and Business System" (CSBS) belong to "Information Technology" (IT) at Vishnu
// Institute of Technology, as "CSE [Cyber Security]" has no faculty of its own at Vishnu Women's University: the sub-
// department keeps its students, sections, subjects and teaching assignments, every faculty member is filed under the
// parent. Run link-csbs-under-it.mjs first (CSBS must already be IT's sub-department).
//
// For each CSBS faculty member (facultyMembers.department == CSBS) it changes ONLY the department stamp
// ("Computer Science and Business System" -> "Information Technology", and the department id where one is stored) on:
//   facultyMembers, users (their login), employeeLeaveProfiles, leaveRequests, permissionRequests, attendanceRecords
// - their own person-level records, matched by their uid. It NEVER touches students, sections, teaching assignments
// (their `department` is the SECTION's, which stays CSBS), timetable slots, student attendance, marks, fees, the HOD seat,
// or any record of someone else.
//
// DRY RUN by default; --apply writes after saving a backup of every document it will change (backups/). Idempotent.
// Undo: node scripts/move-csbs-faculty-to-it.mjs --undo=<backup file> [--apply]
//
//   node scripts/move-csbs-faculty-to-it.mjs
//   node scripts/move-csbs-faculty-to-it.mjs --apply
//   node scripts/move-csbs-faculty-to-it.mjs --undo=backups/move-csbs-faculty-to-it-....json --apply

import { readFileSync } from "node:fs";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply, opt } = parseArgs();
banner(apply);

const COLLEGE_ID = opt("college") ?? "fffeab8b168a4b449dea"; // Vishnu Institute of Technology
const FROM = opt("from") ?? "Computer Science and Business System";
const TO = opt("to") ?? "Information Technology";
const col = db.collection("colleges").doc(COLLEGE_ID);

async function commit(writes) {
  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const w of writes.slice(i, i + 400)) batch.update(db.doc(w.path), w.patch);
    await batch.commit();
  }
}

// ---- Undo: put every stamp back from a backup file ----
if (opt("undo")) {
  const saved = JSON.parse(readFileSync(opt("undo"), "utf8"));
  const writes = saved.map((d) => ({ path: d.path, patch: Object.fromEntries(Object.entries(d.before)) }));
  console.log(`Undo: ${writes.length} documents would get their old department stamp back.`);
  if (!apply) { console.log("Dry run only - add --apply to write."); process.exit(0); }
  await commit(writes);
  console.log("Restored.");
  process.exit(0);
}

const depts = (await col.collection("departments").get()).docs;
const find = (n) => depts.filter((d) => d.get("name") === n);
if (find(FROM).length !== 1 || find(TO).length !== 1) { console.error(`Expected exactly one "${FROM}" and one "${TO}". Nothing done.`); process.exit(1); }
const fromDept = find(FROM)[0];
const toDept = find(TO)[0];
if (fromDept.get("parentDepartmentId") !== toDept.id) {
  console.error(`"${FROM}" is not a sub-department of "${TO}" yet - run link-csbs-under-it.mjs first. Nothing done.`);
  process.exit(1);
}
console.log(`College: ${COLLEGE_ID}\nMove faculty: "${FROM}" (${fromDept.id}) -> "${TO}" (${toDept.id})\n`);

const faculty = (await col.collection("facultyMembers").where("department", "==", FROM).get()).docs;
const uids = new Set(faculty.map((f) => f.get("userUid")).filter(Boolean));
const facultyIds = new Set(faculty.map((f) => f.id));
console.log(`Faculty found: ${faculty.length} (${uids.size} with a login)`);
for (const f of faculty) console.log(`  ${f.get("legalName") ?? f.get("name")} (${f.get("designation") ?? "-"})`);

const plan = []; // { path, before:{field:value}, patch:{field:value}, kind }
const add = (kind, d, fields) => {
  const before = {}; const patch = {};
  for (const [field, [from, to]] of Object.entries(fields)) if (d.get(field) === from) { before[field] = from; patch[field] = to; }
  if (Object.keys(patch).length) plan.push({ kind, path: d.ref.path, before, patch });
};
const dept = { department: [FROM, TO] };
const deptAndId = { department: [FROM, TO], departmentId: [fromDept.id, toDept.id] };

for (const f of faculty) add("facultyMembers", f, deptAndId);
const byUid = async (coll, extra = dept) => {
  const snap = await col.collection(coll).where("department", "==", FROM).get();
  for (const d of snap.docs) {
    const owner = d.get("uid") ?? d.get("userUid") ?? (coll === "attendanceRecords" ? d.get("facultyId") : null) ?? (coll === "users" ? d.id : coll === "employeeLeaveProfiles" ? d.id : null);
    if (owner && uids.has(owner)) add(coll, d, extra);
  }
};
for (const c of ["users", "employeeLeaveProfiles", "leaveRequests", "permissionRequests", "attendanceRecords"]) await byUid(c);
// The login mirror (top-level), when it carries a department stamp.
for (const uid of uids) {
  const s = await db.collection("systemUsers").doc(uid).get();
  if (s.exists && s.get("department") === FROM) add("systemUsers", s, dept);
}

const counts = {};
for (const p of plan) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
console.log("\nStamps to change:");
for (const [k, n] of Object.entries(counts)) console.log(`  ${k.padEnd(22)} ${n}`);
console.log(`  TOTAL ${plan.length} documents (department "${FROM}" -> "${TO}")`);
if (!plan.length) { console.log("\nNothing to do."); process.exit(0); }
if (!apply) { console.log("\nDry run only - nothing written. Add --apply to write."); process.exit(0); }

const file = writeBackup("move-csbs-faculty-to-it", plan.map((p) => ({ path: p.path, kind: p.kind, before: p.before })));
console.log(`\nBackup saved: ${file}`);
await commit(plan);
console.log(`Written ${plan.length} documents.`);

const left = (await col.collection("facultyMembers").where("department", "==", FROM).count().get()).data().count;
const inIT = (await col.collection("facultyMembers").where("department", "==", TO).count().get()).data().count;
console.log(`Check: faculty still under "${FROM}": ${left} | under "${TO}": ${inIT}`);
process.exit(0);
