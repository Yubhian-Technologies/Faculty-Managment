/**
 * READ-ONLY: VIT R23 subjects + semester assignments vs the official R23 list
 * (the tables at the top of r23_subjects_and_consistency_report.md). Writes nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { init } from "./lib/scriptKit.mjs";

const { db } = init();
const col = db.collection("colleges").doc("fffeab8b168a4b449dea");
const DEPT = { CIVIL: "civil", EEE: "electrical", ME: "mechanical", ECE: "electronics &", CSE: "computer science & eng", IT: "information", "AI&DS": "data science", "AI&ML": "machine learning", "CS&BS": "business" };

// ---- official list from the report
const md = readFileSync("r23_subjects_and_consistency_report.md", "utf8").replace(/\r/g, "").split("\n");
const official = []; let dept = null, sem = null;
for (const l of md.slice(0, 960)) {
  const h2 = l.match(/^## \d+\. .*\(`([^`]+)`\)/); if (h2) dept = h2[1];
  const h3 = l.match(/^### (\d)-(\d) /); if (h3) sem = (+h3[1] - 1) * 2 + +h3[2];
  const r = l.match(/^\| \d+ \| `([^`]+)` \| (.+?) \| (.+?) \|$/);
  if (r && dept && sem) official.push({ dept, sem, code: r[1], name: r[2].trim(), credits: r[3].trim() });
}
console.log("official rows:", official.length);

const [subs, asg, depts] = await Promise.all([
  col.collection("subjects").get(),
  col.collection("subjectSemesterAssignments").get(),
  col.collection("departments").get(),
]);
const deptName = new Map(depts.docs.map((d) => [d.id, d.data().name]));
const subjects = subs.docs.map((d) => ({ id: d.id, ...d.data() }));
const r23 = subjects.filter((s) => s.regulation === "R23");
const byId = new Map(subjects.map((s) => [s.id, s]));
const deptKey = (name) => Object.entries(DEPT).find(([, v]) => name.toLowerCase().includes(v))?.[0];
// careful: "computer science & eng" must not catch CS&BS / AI branches
const keyOf = (name) => {
  const n = name.toLowerCase();
  if (n.includes("business")) return "CS&BS";
  if (n.includes("data science")) return "AI&DS";
  if (n.includes("machine learning")) return "AI&ML";
  if (n.includes("information")) return "IT";
  if (n.includes("civil")) return "CIVIL";
  if (n.includes("mechanical")) return "ME";
  if (n.includes("electrical")) return "EEE";
  if (n.includes("electronics")) return "ECE";
  if (n.includes("computer science")) return "CSE";
  return null;
};
const A = asg.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.regulation === "R23" || byId.get(a.subjectId)?.regulation === "R23");
const out = { semMismatch: [], notOfficialForDept: [], officialNotAssigned: [], orphanAssign: [], inactive: 0, nameDiff: [], dupCodes: [], yearSemInconsistent: [] };

const offBy = new Map(); for (const o of official) offBy.set(`${o.dept}|${o.code}`, o);
const asgBy = new Map();
for (const a of A) {
  const k = keyOf(a.departmentName ?? deptName.get(a.departmentId) ?? "");
  const code = a.subjectCode;
  if (!byId.has(a.subjectId)) out.orphanAssign.push({ id: a.id, code, dept: k, sem: a.semester });
  if (a.year && a.semester && Math.ceil(a.semester / 2) !== a.year) out.yearSemInconsistent.push({ id: a.id, code, dept: k, year: a.year, sem: a.semester });
  const o = offBy.get(`${k}|${code}`);
  if (!o) { out.notOfficialForDept.push({ id: a.id, code, name: a.subjectName, dept: k, year: a.year, sem: a.semester, active: a.isActive }); continue; }
  asgBy.set(`${k}|${code}`, a);
  if (o.sem !== a.semester) out.semMismatch.push({ id: a.id, code, name: a.subjectName, dept: k, year: a.year, assigned: a.semester, official: o.sem, active: a.isActive });
}
for (const o of official) if (!asgBy.has(`${o.dept}|${o.code}`)) out.officialNotAssigned.push(o);

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const seen = new Map();
for (const s of r23) {
  (seen.get(s.code) ?? seen.set(s.code, []).get(s.code)).push(s.id);
  const o = official.find((x) => x.code === s.code);
  if (o && norm(o.name) !== norm(s.name ?? "")) out.nameDiff.push({ id: s.id, code: s.code, db: s.name, official: o.name });
  if (o && Number(o.credits) !== Number(s.credits) && o.credits !== "—") out.nameDiff.push({ id: s.id, code: s.code, creditsDb: s.credits, creditsOfficial: o.credits });
}
for (const [c, ids] of seen) if (ids.length > 1) out.dupCodes.push({ code: c, ids });

const counts = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Array.isArray(v) ? v.length : v]));
console.log("R23 subjects:", r23.length, "R23 assignments:", A.length);
console.log(counts);
writeFileSync(process.env.OUT ?? "backups/r23-audit.json", JSON.stringify(out, null, 2));
for (const k of ["semMismatch", "yearSemInconsistent", "dupCodes", "orphanAssign"]) { console.log("\n==", k); out[k].slice(0, 40).forEach((x) => console.log(JSON.stringify(x))); }
console.log("\n== officialNotAssigned (first 60)"); out.officialNotAssigned.slice(0, 60).forEach((x) => console.log(x.dept, x.sem, x.code, x.name));
console.log("\n== notOfficialForDept (first 60)"); out.notOfficialForDept.slice(0, 60).forEach((x) => console.log(JSON.stringify(x)));
