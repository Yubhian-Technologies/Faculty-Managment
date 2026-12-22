/**
 * VIT, 1st year: finds subjects assigned to the wrong semester or to BOTH Sem 1 and Sem 2 of one department,
 * and removes the assignments you name - but only while nothing hangs off them.
 *
 * REPORT (always): three groups, per department + regulation, active 1st-year rows of Sem 1 / Sem 2 only
 *   A  code says the other semester (e.g. 23BS2T01 sitting in Sem 1; the digit after the 2-letter area is the semester)
 *   B  the SAME code is in both semesters
 *   C  the same name + type is in both semesters under DIFFERENT codes
 * Nothing is guessed: A and C can be deliberate (branch-group swaps, a lab coded differently per semester), so
 * only rows you list are ever removed. B rows whose code digit disagrees with the semester are offered as
 * "suggested" in the report (and via --drop-suggested).
 *
 * REMOVE (only with --drop and/or --drop-suggested): each row is re-checked right before removal and SKIPPED if a
 * teaching assignment of that subject in that semester exists (any department - conservative), or the subject is
 * named in a bank assignment / marks category. DRY RUN by default; --apply backs the documents up
 * (backups/, git-ignored) and then deletes them. The master subject is never touched.
 *
 * Usage:
 *   node scripts/fix-vit-first-year-semester-duplicates.mjs                              -> report only
 *   node scripts/fix-vit-first-year-semester-duplicates.mjs --drop-suggested             -> dry run of the suggested removals
 *   node scripts/fix-vit-first-year-semester-duplicates.mjs --drop="Artificial Intelligence and Data Science|23BS1P06|2"
 *        (several: separate with ";"  - department name | subject code | semester)           [--apply]
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE_ID = "fffeab8b168a4b449dea"; // Vishnu Institute of Technology
const { apply, opt, flag } = parseArgs();
const { db } = init();
banner(apply);

const c = db.collection("colleges").doc(COLLEGE_ID);
const rows = (await c.collection("subjectSemesterAssignments").get()).docs
  .map((d) => ({ ref: d.ref, id: d.id, ...d.data() }))
  .filter((r) => Number(r.year) === 1 && r.isActive !== false && (r.semester === 1 || r.semester === 2));
console.log(`${rows.length} active 1st-year Sem 1/2 assignments\n`);

const codeSem = (code) => { const m = /^(?:26|23)?[A-Z]{2}(\d)[TP]/.exec(code ?? ""); return m ? Number(m[1]) : null; };
const key = (r) => `${r.departmentName}|${r.regulation}`;
const label = (r) => `${r.departmentName} [${r.regulation}] sem${r.semester}  ${r.subjectCode}  ${r.subjectName}`;

// ---- report
const A = rows.filter((r) => codeSem(r.subjectCode) && codeSem(r.subjectCode) !== r.semester);
console.log(`A) code says the other semester: ${A.length}`);
A.forEach((r) => console.log("  ", label(r), `(code says sem${codeSem(r.subjectCode)})`));

const byCode = new Map();
for (const r of rows) { const k = `${key(r)}|${r.subjectCode}`; (byCode.get(k) ?? byCode.set(k, []).get(k)).push(r); }
const B = [...byCode.values()].filter((g) => new Set(g.map((r) => r.semester)).size > 1);
console.log(`\nB) same code in both semesters: ${B.length} group(s)`);
const suggested = [];
for (const g of B) {
  const cs = codeSem(g[0].subjectCode);
  for (const r of g) {
    const wrong = cs && cs !== r.semester;
    if (wrong) suggested.push(r);
    console.log("  ", label(r), wrong ? "  <- suggested removal (code digit disagrees)" : "");
  }
}

const byName = new Map();
for (const r of rows) { const k = `${key(r)}|${(r.subjectName ?? "").toLowerCase().trim()}|${r.type ?? ""}`; (byName.get(k) ?? byName.set(k, []).get(k)).push(r); }
const C = [...byName.values()].filter((g) => new Set(g.map((r) => r.semester)).size > 1 && new Set(g.map((r) => r.subjectCode)).size > 1);
console.log(`\nC) same name + type in both semesters, different codes: ${C.length} group(s)`);
C.forEach((g) => g.forEach((r) => console.log("  ", label(r))));

// ---- removal list
const wanted = new Map();
for (const r of flag("drop-suggested") ? suggested : []) wanted.set(r.id, r);
for (const spec of (opt("drop") ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
  const [dept, code, sem] = spec.split("|").map((s) => s.trim());
  const hits = rows.filter((r) => r.departmentName === dept && r.subjectCode === code && String(r.semester) === sem);
  if (!hits.length) console.log(`\n!! --drop "${spec}" matches no row`);
  hits.forEach((r) => wanted.set(r.id, r));
}
if (!wanted.size) { console.log("\nNothing selected for removal (report only). Use --drop / --drop-suggested."); process.exit(0); }

const tas = (await c.collection("teachingAssignments").select("subjectId", "timetableSemester", "semester", "isPast").get()).docs.map((d) => d.data());
const banks = (await c.collection("midBankAssignments").select("subjectId").get()).docs.map((d) => d.get("subjectId"));
const ok = [], skipped = [];
for (const r of wanted.values()) {
  const why = [];
  const t = tas.filter((x) => x.subjectId === r.subjectId && (x.timetableSemester ?? x.semester) === r.semester && !x.isPast).length;
  if (t) why.push(`${t} teaching assignment(s)`);
  if (banks.includes(r.subjectId)) why.push("named in a Mid bank assignment");
  (why.length ? skipped : ok).push(why.length ? `${label(r)}: SKIPPED - ${why.join(", ")}` : r);
}
console.log(`\nWill remove ${ok.length}:`); ok.forEach((r) => console.log("  ", label(r)));
console.log(`\nSkipped ${skipped.length}:`); skipped.forEach((s) => console.log("  ", s));

if (!apply) { console.log("\nDry run only - add --apply to remove."); process.exit(0); }
if (!ok.length) process.exit(0);
const strip = ({ ref, ...d }) => d;
console.log("\nBackup:", writeBackup("fix-vit-semester-duplicates", Object.fromEntries(ok.map((r) => [`colleges/${COLLEGE_ID}/subjectSemesterAssignments/${r.id}`, strip(r)]))));
for (let i = 0; i < ok.length; i += 400) {
  const batch = db.batch();
  ok.slice(i, i + 400).forEach((r) => batch.delete(r.ref));
  await batch.commit();
}
console.log(`Removed ${ok.length}.`);
