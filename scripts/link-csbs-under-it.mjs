// Makes "Computer Science and Business System" (CSBS) a sub-department of "Information Technology" (IT) at Vishnu
// Institute of Technology, the way "CSE [Cyber Security]" sits under "Computer Science and Engineering" at Vishnu
// Women's University. The app has no screen for re-parenting an existing department (it only supports promoting a
// sub-department back to top level), so this writes the three fields that make the link:
//
//   CSBS: parentDepartmentId = <IT's id>, departmentRole = "CHILD"
//   IT:   hasSubDepartments = true, parentRunsOwnSections = true   (IT keeps its own sections)
//
// What it NEVER does: rename anything (name, code and id stay, so nothing filed under CSBS's name or id - students,
// sections, faculty, logins, teaching assignments, timetable slots, attendance, leave, the HOD seat, its own B.Tech
// course - is touched), or write anywhere except these two department documents.
//
// DRY RUN by default; --apply writes, after saving a JSON backup of both documents to backups/ (to undo: restore the
// backup, or use the app's "make top-level" on CSBS and clear the two IT flags). Idempotent.
//
//   node scripts/link-csbs-under-it.mjs
//   node scripts/link-csbs-under-it.mjs --apply
//   node scripts/link-csbs-under-it.mjs --college=<college id> --parent="Information Technology" --child="Computer Science and Business System"

import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply, opt } = parseArgs();
banner(apply);

const COLLEGE_ID = opt("college") ?? "fffeab8b168a4b449dea"; // Vishnu Institute of Technology
const PARENT_NAME = opt("parent") ?? "Information Technology";
const CHILD_NAME = opt("child") ?? "Computer Science and Business System";

const college = await db.collection("colleges").doc(COLLEGE_ID).get();
if (!college.exists) { console.error(`No college ${COLLEGE_ID}.`); process.exit(1); }
console.log(`College: ${college.get("name")} (${COLLEGE_ID})`);

const depts = await db.collection("colleges").doc(COLLEGE_ID).collection("departments").get();
const byName = (n) => depts.docs.filter((d) => d.get("name") === n);
const [parents, children] = [byName(PARENT_NAME), byName(CHILD_NAME)];
if (parents.length !== 1 || children.length !== 1) {
  console.error(`Expected exactly one "${PARENT_NAME}" and one "${CHILD_NAME}"; found ${parents.length} and ${children.length}. Nothing done.`);
  process.exit(1);
}
const parent = parents[0];
const child = children[0];
const p = parent.data();
const c = child.data();
console.log(`Parent: ${p.name} (${parent.id}) | Child: ${c.name} (${child.id})`);

// Safety checks - stop rather than guess.
if (p.parentDepartmentId) { console.error(`"${p.name}" is itself a sub-department (parent ${p.parentDepartmentId}); the tree is one level deep. Nothing done.`); process.exit(1); }
if (c.hasSubDepartments) { console.error(`"${c.name}" has sub-departments of its own; it cannot become a child. Nothing done.`); process.exit(1); }
if (depts.docs.some((d) => d.get("parentDepartmentId") === child.id)) { console.error(`Another department is a child of "${c.name}". Nothing done.`); process.exit(1); }
if (c.parentDepartmentId && c.parentDepartmentId !== parent.id) { console.error(`"${c.name}" already has a different parent (${c.parentDepartmentId}). Nothing done.`); process.exit(1); }

const childPatch = {};
if (c.parentDepartmentId !== parent.id) childPatch.parentDepartmentId = parent.id;
if (c.departmentRole !== "CHILD") childPatch.departmentRole = "CHILD";
const parentPatch = {};
if (p.hasSubDepartments !== true) parentPatch.hasSubDepartments = true;
if (p.parentRunsOwnSections !== true) parentPatch.parentRunsOwnSections = true;

const show = (label, before, patch) => {
  const keys = Object.keys(patch);
  if (!keys.length) { console.log(`\n${label}: already as wanted - nothing to write.`); return; }
  console.log(`\n${label}:`);
  for (const k of keys) console.log(`  ${k}: ${JSON.stringify(before[k] ?? null)}  ->  ${JSON.stringify(patch[k])}`);
};
show(`CHILD  ${c.name}`, c, childPatch);
show(`PARENT ${p.name}`, p, parentPatch);

if (!Object.keys(childPatch).length && !Object.keys(parentPatch).length) { console.log("\nNothing to do."); process.exit(0); }
if (!apply) { console.log("\nDry run only - nothing written. Add --apply to write."); process.exit(0); }

const file = writeBackup("link-csbs-under-it", [
  { path: parent.ref.path, data: p },
  { path: child.ref.path, data: c },
]);
console.log(`\nBackup saved: ${file}`);
const batch = db.batch();
if (Object.keys(childPatch).length) batch.update(child.ref, childPatch);
if (Object.keys(parentPatch).length) batch.update(parent.ref, parentPatch);
await batch.commit();
console.log("Written (one atomic batch).");

const after = (await db.collection("colleges").doc(COLLEGE_ID).collection("departments").get()).docs;
const a = after.find((d) => d.id === child.id).data();
const b = after.find((d) => d.id === parent.id).data();
console.log(`\nCheck: ${a.name} -> parentDepartmentId=${a.parentDepartmentId} (${a.parentDepartmentId === parent.id ? "OK" : "WRONG"}), role=${a.departmentRole}`);
console.log(`Check: ${b.name} -> hasSubDepartments=${b.hasSubDepartments}, parentRunsOwnSections=${b.parentRunsOwnSections}`);
process.exit(0);
