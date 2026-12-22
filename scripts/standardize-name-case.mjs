// Name-case standard for existing data: UPPER CASE names, titles MR. / MRS. / MS. / DR. in their own field, logins' copies in step.
//
//   node scripts/standardize-name-case.mjs                         dry run (default): the plan per college, writes nothing
//   node scripts/standardize-name-case.mjs --college=<id>          one college
//   node scripts/standardize-name-case.mjs --apply                 writes (after saving a backup in backups/)
//   node scripts/standardize-name-case.mjs --rollback=<file> --apply   puts the saved values back
//
// Writes ONLY these fields: facultyMembers (legalName, honorific, displayName, displaySurname), students.name,
// supportingStaff.legalName, candidates.name, users.name + systemUsers.name (the login copies), the college's honorific
// catalog names, the roll registry's copy of a changed student name, and the Firebase Auth display name of a changed login.
// Never touched: ids, registration numbers, mobiles, emails, logins, passwords, and the historical copies (attendance,
// timetable, leave, teaching assignments ...). Idempotent: a second run finds nothing to change.
import { readFileSync } from "node:fs";
import { FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";
import { planCollege } from "./lib/nameCasePlan.mjs";

const { db, auth } = init();
const { apply, opt } = parseArgs();
const only = opt("college");
const rollbackFile = opt("rollback");
banner(apply);

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

if (rollbackFile) {
  const b = JSON.parse(readFileSync(rollbackFile, "utf8"));
  console.log(`Rollback of ${b.at}: ${b.changes.length} field values, ${b.auth.length} Auth display names.`);
  if (!apply) { console.log("Dry run - add --apply to roll back."); process.exit(0); }
  const byPath = new Map();
  for (const c of b.changes) (byPath.get(c.path) ?? byPath.set(c.path, {}).get(c.path))[c.field] = c.before === null ? FieldValue.delete() : c.before;
  for (const part of chunk([...byPath], 400)) {
    const batch = db.batch();
    for (const [path, fields] of part) batch.set(db.doc(path), fields, { merge: true });
    await batch.commit();
  }
  for (const a of b.auth) { try { await auth.updateUser(a.uid, { displayName: a.before ?? undefined }); } catch (e) { console.log("Auth not restored:", a.uid, e.code ?? e.message); } }
  console.log("Rolled back.");
  process.exit(0);
}

const colleges = (await db.collection("colleges").get()).docs.filter((d) => !only || d.id === only);
const all = []; const allAuth = []; const perCollege = [];
for (const c of colleges) {
  const { changes, authNames } = await planCollege(db, c.id);
  for (const ch of changes) all.push({ college: c.id, ...ch });
  for (const a of authNames) allAuth.push({ college: c.id, ...a });
  const by = {};
  for (const ch of changes) { const k = `${ch.path.split("/").slice(-2, -1)[0]}.${ch.field}`; by[k] = (by[k] ?? 0) + 1; }
  perCollege.push({ college: `${c.get("name") ?? c.id} (${c.id})`, total: changes.length, by });
}
console.log("Changes per college:");
for (const p of perCollege) if (p.total) console.log(`  ${p.college}: ${p.total}  ${JSON.stringify(p.by)}`);
console.log(`\nTotal: ${all.length} field changes, ${allAuth.length} Firebase Auth display names.`);
for (const ch of all.slice(0, 15)) console.log(`  ${ch.path} ${ch.field}: ${JSON.stringify(ch.before)} -> ${JSON.stringify(ch.after)}`);

if (!apply) {
  const report = writeBackup("name-case-dry-run", { at: new Date().toISOString(), perCollege, changes: all, authDisplayNames: allAuth });
  console.log(`\nFull report (document ids, old and new values, per-college counts): ${report}`);
  console.log("Dry run - nothing written. Add --apply to write (a backup is saved first).");
  process.exit(0);
}
if (all.length === 0) { console.log("Nothing to do."); process.exit(0); }

// Backup first: the old value of every field about to change, and the old Auth display names.
const authBefore = [];
for (const a of allAuth) { try { authBefore.push({ uid: a.uid, before: (await auth.getUser(a.uid)).displayName ?? null, after: a.after }); } catch { /* no Auth user: nothing to change */ } }
const file = writeBackup("name-case", { at: new Date().toISOString(), changes: all, auth: authBefore });
console.log(`\nBackup saved: ${file}`);

const byPath = new Map();
for (const c of all) (byPath.get(c.path) ?? byPath.set(c.path, {}).get(c.path))[c.field] = c.after;
for (const part of chunk([...byPath], 400)) {
  const batch = db.batch();
  for (const [path, fields] of part) batch.update(db.doc(path), fields);
  await batch.commit();
}
let authDone = 0;
for (const a of authBefore) { try { await auth.updateUser(a.uid, { displayName: a.after }); authDone++; } catch (e) { console.log("Auth display name not changed:", a.uid, e.code ?? e.message); } }
for (const c of colleges) {
  const n = all.filter((x) => x.college === c.id).length;
  if (n) await db.collection("colleges").doc(c.id).collection("auditLogs").add({ collegeId: c.id, action: "NAME_CASE_STANDARDIZED", performedBy: "script", performedByName: "standardize-name-case", details: { fieldChanges: n }, timestamp: new Date() });
}
console.log(`Applied: ${byPath.size} documents, ${authDone} Auth display names.`);

// Idempotency check: a second plan must find nothing left.
let left = 0;
for (const c of colleges) left += (await planCollege(db, c.id)).changes.length;
console.log(left === 0 ? "Re-check: nothing left to change." : `Re-check: ${left} changes still planned - STOP and look.`);
console.log(`Roll back with: node scripts/standardize-name-case.mjs --rollback="${file}" --apply`);
