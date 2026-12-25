/**
 * READ-ONLY (never writes; there is no --apply). Step 1 of the VIT R23 clean-up in
 * docs/audits/vit-r23-issues-for-dean-2026-12-16.md.
 *
 * For the report's Issue 1 / Issue 6 (official codes folded into another subject) and Issue 2 (assignments under a
 * non-official code) it answers, before anything is changed:
 *   1. Does each "missing" official code really not exist, and which subject holds it in `previousCodes`?
 *   2. Is each kept subject shared by several departments (so it must be split) or used by one (so a re-code is enough)?
 *   3. How much already hangs on each (kept subject, department) pair - teaching assignments, timetable slots,
 *      attendance, marks, syllabus, ... - i.e. what a split / re-point has to carry across?
 *   4. Does any code the plan would create clash with a subject or a subjectKeys lock that already exists?
 *
 * The three tables are read straight from the report, so the Dean's final version can be re-checked by re-running it.
 *
 * Usage: node scripts/audit-vit-r23-references.mjs [--file=docs/audits/vit-r23-issues-for-dean-2026-12-16.md]
 * Output: a console summary and backups/vit-r23-references-<timestamp>.json (git-ignored).
 */
import { readFileSync } from "node:fs";
import { init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const REPORT = opt("file") ?? "docs/audits/vit-r23-issues-for-dean-2026-12-16.md";
const COLLEGE = "fffeab8b168a4b449dea"; // Vishnu Institute of Technology
const { db } = init();
const college = db.collection("colleges").doc(COLLEGE);
console.log("MODE: READ-ONLY (this script never writes)\n");

// ---- 1. the report's tables ------------------------------------------------------------------------------------------
const lines = readFileSync(REPORT, "utf8").split("\n");
const section = (n) => {
  const start = lines.findIndex((l) => l.startsWith(`## Issue ${n}:`));
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.split("|").slice(2, -1).map((c) => c.trim()));
};
const splitCodeName = (s) => { const i = s.indexOf(" - "); return i < 0 ? { code: s, name: "" } : { code: s.slice(0, i).trim(), name: s.slice(i + 3).trim() }; };
// "CIVIL 1-2, CSE 1-2" -> [{dept:"CIVIL", sem:"1-2"}]
const deptSems = (s) => s.split(/[,;]/).map((x) => x.trim().match(/^(.+) (\d-\d)$/)).filter(Boolean).map((m) => ({ dept: m[1], sem: m[2] }));

const issue1 = section(1).map(([code, name, credits, where, issue]) => ({ code, name, credits: Number(credits), where: deptSems(where), keptCode: issue.match(/into (?:\S+ \()?([^\s)]+)/)?.[1] }));
const issue2 = section(2).map(([dept, sem, cur, off, solution]) => ({ dept, sem, current: splitCodeName(cur), official: splitCodeName(off), createsOfficial: /^Create/.test(solution) }));
const issue6 = section(6).map(([kept, subject, merged, belong]) => ({ kept, subject, merged: merged.split(",").map((x) => x.trim()), belong: deptSems(belong.replace(/;/g, ",")) }));
console.log(`Report: Issue 1 = ${issue1.length} codes, Issue 2 = ${issue2.length} assignments, Issue 6 = ${issue6.length} merged subjects`);

// ---- 2. the live data ------------------------------------------------------------------------------------------------
const [subSnap, deptSnap, secSnap, ssaSnap, keySnap] = await Promise.all(["subjects", "departments", "sections", "subjectSemesterAssignments", "subjectKeys"].map((c) => college.collection(c).get()));
const subjects = subSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
const deptKey = (name = "") => {
  const n = name.toLowerCase();
  if (n.includes("business")) return "CS&BS"; if (n.includes("data science")) return "AI&DS"; if (n.includes("machine learning")) return "AI&ML";
  if (n.includes("information")) return "IT"; if (n.includes("civil")) return "CIVIL"; if (n.includes("mechanical")) return "ME";
  if (n.includes("electrical")) return "EEE"; if (n.includes("electronics")) return "ECE"; if (n.includes("computer science")) return "CSE";
  return name;
};
const deptOf = new Map(deptSnap.docs.map((d) => [d.id, deptKey(d.get("name"))]));
const sectionDept = new Map(secSnap.docs.map((d) => [d.id, deptOf.get(d.get("departmentId")) ?? deptKey(d.get("department"))]));
const semOf = (s) => `${Math.ceil(s / 2)}-${s % 2 === 0 ? 2 : 1}`;
const r23 = subjects.filter((s) => s.regulation === "R23");
const activeR23 = r23.filter((s) => s.isActive !== false && !s.mergedInto);
const byCode = new Map(); for (const s of activeR23) (byCode.get(s.code) ?? byCode.set(s.code, []).get(s.code)).push(s);
const byPrev = new Map(); for (const s of activeR23) for (const c of s.previousCodes ?? []) (byPrev.get(c) ?? byPrev.set(c, []).get(c)).push(s);
const lockedKeys = new Set(keySnap.docs.map((d) => d.id));
const assignments = ssaSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

// Which departments use a subject (from semester assignments - the curriculum view).
const usage = new Map();
for (const a of assignments) {
  const k = deptOf.get(a.departmentId) ?? deptKey(a.departmentName);
  (usage.get(a.subjectId) ?? usage.set(a.subjectId, []).get(a.subjectId)).push({ dept: k, sem: semOf(a.semester) });
}

// ---- 3. what hangs on a subject, per department ----------------------------------------------------------------------
// Every collection of the college is searched by `subjectId` / `subjectIds` (same discovery as merge-subjects.mjs).
const collections = (await college.listCollections()).map((c) => c.id).filter((c) => !["subjects", "semesterArchives"].includes(c));
const assignmentDept = new Map(); // teaching assignment id -> dept (filled in full before any footprint is read)
const deptFromDoc = (x) => deptOf.get(x.departmentId) ?? (x.sectionId && sectionDept.get(x.sectionId)) ?? (x.assignmentId && assignmentDept.get(x.assignmentId)) ?? (x.department ? deptKey(x.department) : null) ?? (x.departmentName ? deptKey(x.departmentName) : null) ?? "(no department on record)";
for (const d of (await college.collection("teachingAssignments").get()).docs) assignmentDept.set(d.id, deptFromDoc(d.data()));
// One query at a time per collection would take ~25 min for 28 subjects, so run a bounded number in parallel.
// Each query has a timeout (a stalled one used to end the whole run silently) and is retried once.
const FIELDS = ["departmentId", "department", "departmentName", "sectionId", "assignmentId"];
const withTimeout = (p, ms, what) => { let t; return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`timeout: ${what}`)), ms); })]).finally(() => clearTimeout(t)); };
async function runQuery(col, field, op, subjectId) {
  const q = college.collection(col).where(field, op, subjectId).select(...FIELDS);
  for (let attempt = 1; ; attempt++) {
    try { return (await withTimeout(q.get(), 30000, `${col}.${field}`)).docs; }
    catch (e) { if (attempt >= 2) { problem(`could not read ${col} by ${field} for ${subjectId}: ${e.message}`); return []; } }
  }
}
async function pool(items, size, fn) {
  const results = []; let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]); } }));
  return results;
}
async function footprint(subjectId) {
  const out = {}; // collection -> dept -> count
  const jobs = collections.flatMap((col) => [[col, "subjectId", "=="], [col, "subjectIds", "array-contains"]]);
  const found = await pool(jobs, 12, ([col, field, op]) => runQuery(col, field, op, subjectId).then((docs) => [col, docs]));
  const seen = new Set();
  for (const [col, docs] of found) for (const d of docs) {
    if (seen.has(`${col}/${d.id}`)) continue; seen.add(`${col}/${d.id}`);
    const k = deptFromDoc(d.data()); out[col] ??= {}; out[col][k] = (out[col][k] ?? 0) + 1;
  }
  return out;
}

// ---- 4. check each kept subject --------------------------------------------------------------------------------------
const report = { generatedAt: new Date().toISOString(), college: COLLEGE, issue1: [], keptSubjects: [], issue2: [], problems: [] };
const problem = (m) => { report.problems.push(m); console.log("  PROBLEM:", m); };

console.log("\n== Issue 1: do the 'missing' official codes really not exist? ==");
for (const r of issue1) {
  const exact = byCode.get(r.code) ?? [];
  const holders = byPrev.get(r.code) ?? [];
  const note = { code: r.code, name: r.name, existsAsCode: exact.map((s) => s.id), previousCodeOf: holders.map((s) => ({ id: s.id, code: s.code })), keyLocked: lockedKeys.has(r.code) };
  report.issue1.push(note);
  if (exact.length) problem(`${r.code} already exists as an active subject (${exact.map((s) => s.id).join(", ")}) - the report is out of date for it`);
  else if (holders.length !== 1) problem(`${r.code}: expected exactly one subject holding it in previousCodes, found ${holders.length} (${holders.map((s) => s.code).join(", ") || "none"})`);
}
console.log(`  ${issue1.length} codes checked, ${report.problems.length} problem(s) so far`);

console.log("\n== Issue 6: each kept subject, its departments and what hangs on it ==");
for (const r of issue6) {
  const kept = (byCode.get(r.kept) ?? []);
  if (kept.length !== 1) { problem(`kept code "${r.kept}" matches ${kept.length} active R23 subject(s)`); continue; }
  const s = kept[0];
  const depts = [...new Set((usage.get(s.id) ?? []).map((u) => u.dept))].sort();
  const fp = await footprint(s.id);
  const entry = { code: r.kept, id: s.id, name: s.name, mergedCodes: r.merged, departments: depts, usage: usage.get(s.id) ?? [], footprint: fp, previousCodes: s.previousCodes ?? [] };
  report.keptSubjects.push(entry);
  const shared = depts.length > 1;
  console.log(`\n  ${r.kept} "${s.name}" (${s.id})  merged: ${r.merged.join(", ")}`);
  console.log(`    departments using it: ${depts.join(", ") || "none"}${shared ? "  <- SHARED, must be split" : ""}`);
  for (const [col, perDept] of Object.entries(fp)) console.log(`    ${col.padEnd(28)} ${Object.entries(perDept).map(([d, n]) => `${d}:${n}`).join("  ")}`);
  const missing = r.merged.filter((m) => !(s.previousCodes ?? []).includes(m));
  if (missing.length) problem(`${r.kept} does not remember ${missing.join(", ")} in previousCodes`);
  // a merged code that belongs to a department the subject is NOT used in would mean the report is wrong about who is affected
  for (const b of r.belong) if (!depts.includes(b.dept)) problem(`${r.kept}: report says ${b.dept} uses it, but no ${b.dept} semester assignment points at it`);
}

console.log("\n== Issue 2: each 'move to official code' target ==");
for (const r of issue2) {
  const cur = byCode.get(r.current.code) ?? [];
  const target = byCode.get(r.official.code) ?? [];
  const row = { dept: r.dept, sem: r.sem, current: r.current.code, official: r.official.code, currentSubjects: cur.map((s) => s.id), targetSubjects: target.map((s) => s.id), createsOfficial: r.createsOfficial };
  report.issue2.push(row);
  if (!cur.length && !r.current.code.startsWith("23")) problem(`Issue 2 ${r.dept} ${r.sem}: current code ${r.current.code} matches no active R23 subject`);
  if (!r.createsOfficial && target.length !== 1) problem(`Issue 2 ${r.dept} ${r.sem}: "move to ${r.official.code}" but ${target.length} active subject(s) hold that code`);
  if (r.createsOfficial && target.length) problem(`Issue 2 ${r.dept} ${r.sem}: ${r.official.code} is to be created but already exists`);
}

// every create-target needs a free code, a free name+code lock, and a plain code that cannot collide
const toCreate = [...new Set(issue1.map((r) => r.code))];
const clashes = toCreate.filter((c) => byCode.has(c) || lockedKeys.has(c));
console.log(`\n== Codes to create: ${toCreate.length}; already taken by a subject or key lock: ${clashes.length} ${clashes.join(", ")}`);
for (const c of clashes) problem(`code ${c} is already taken`);

// ---- 5. summary ------------------------------------------------------------------------------------------------------
const split = report.keptSubjects.filter((k) => k.departments.length > 1);
const single = report.keptSubjects.filter((k) => k.departments.length === 1);
console.log(`\nSUMMARY: ${report.keptSubjects.length} kept subjects - ${split.length} shared by several departments (split needed), ${single.length} used by one department (re-code only).`);
const withData = report.keptSubjects.filter((k) => Object.keys(k.footprint).some((c) => !["subjectSemesterAssignments", "teachingAssignments"].includes(c)));
console.log(`         ${withData.length} kept subjects also have records beyond assignments (timetable / attendance / marks / syllabus ...).`);
console.log(`         ${report.problems.length} problem(s) to resolve before any change.`);
console.log("\nSaved:", writeBackup("vit-r23-references", report));
