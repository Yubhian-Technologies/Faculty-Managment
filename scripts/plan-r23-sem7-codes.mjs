/** READ-ONLY plan: map VIT R23 semester-7 nickname subjects to the official R23 codes, per department. Writes nothing. */
import { readFileSync, writeFileSync } from "node:fs";
import { init } from "./lib/scriptKit.mjs";
const { db } = init();
const col = db.collection("colleges").doc("fffeab8b168a4b449dea");
const keyOf = (n) => { n = n.toLowerCase(); return n.includes("business") ? "CS&BS" : n.includes("data science") ? "AI&DS" : n.includes("machine learning") ? "AI&ML" : n.includes("information") ? "IT" : n.includes("civil") ? "CIVIL" : n.includes("mechanical") ? "ME" : n.includes("electrical") ? "EEE" : n.includes("electronics") ? "ECE" : n.includes("computer science") ? "CSE" : null; };
const norm = (s) => s.toLowerCase().replace(/\(.*?\)/g, "").replace(/\/ swayam.*$/, "").replace(/&/g, "and").replace(/resources/g, "resource").replace(/\bdesign and development\b/, "design and development").replace(/[^a-z0-9]/g, "");
const md = readFileSync("r23_subjects_and_consistency_report.md", "utf8").split("\n").slice(0, 960);
const off = []; let dept, sem;
for (const l of md) { const a = l.match(/^## \d+\. .*\(`([^`]+)`\)/); if (a) dept = a[1]; const b = l.match(/^### (\d)-(\d) /); if (b) sem = (+b[1] - 1) * 2 + +b[2]; const r = l.match(/^\| \d+ \| `([^`]+)` \| (.+?) \| (.+?) \|$/); if (r && sem === 7) off.push({ dept, code: r[1], name: r[2].trim() }); }
const [subs, asg, depts] = await Promise.all(["subjects", "subjectSemesterAssignments", "departments"].map((n) => col.collection(n).get()));
const dn = new Map(depts.docs.map((d) => [d.id, d.data().name]));
const subjects = new Map(subs.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
const officialDoc = (code) => [...subjects.values()].filter((s) => s.code === code && s.regulation === "R23" && s.isActive !== false);
const sem7 = asg.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => a.regulation === "R23" && a.semester === 7);
const plan = new Map(); const unresolved = [];
for (const a of sem7) {
  const k = keyOf(a.departmentName ?? dn.get(a.departmentId) ?? "");
  if (off.some((o) => o.dept === k && o.code === a.subjectCode)) continue; // already official
  const subj = subjects.get(a.subjectId);
  const cands = off.filter((o) => o.dept === k && (norm(o.name) === norm(a.subjectName) || norm(o.name).startsWith(norm(a.subjectName)) || norm(a.subjectName).startsWith(norm(o.name))));
  const tgt = cands.length === 1 ? cands[0] : null;
  if (!tgt) { unresolved.push({ dept: k, code: a.subjectCode, name: a.subjectName, subjectId: a.subjectId, cands: cands.map((c) => c.code) }); continue; }
  const docs = officialDoc(tgt.code);
  const e = plan.get(a.subjectId) ?? { nick: a.subjectCode, name: a.subjectName, targets: new Map() };
  e.targets.set(k, { code: tgt.code, docs: docs.map((d) => d.id) });
  plan.set(a.subjectId, e);
}
console.log("sem-7 assignments:", sem7.length, "| nickname subjects mapped:", plan.size, "| unresolved:", unresolved.length);
const clean = [], split = [];
for (const [id, e] of plan) {
  const codes = new Set([...e.targets.values()].map((t) => t.code));
  const row = { nickId: id, nick: e.nick, name: e.name, depts: [...e.targets].map(([d, t]) => `${d}->${t.code}[${t.docs.length}doc]`).join(" ") };
  (codes.size === 1 && [...e.targets.values()][0].docs.length === 1 ? clean : split).push({ ...row, keep: [...e.targets.values()][0].docs[0] });
}
console.log("\n== CLEAN 1:1 (merge nickname into official doc) :", clean.length); clean.forEach((r) => console.log(`${r.nick.padEnd(12)} ${r.nickId} -> ${r.keep}  ${r.depts}`));
console.log("\n== SPLIT / needs care :", split.length); split.forEach((r) => console.log(`${r.nick.padEnd(12)} ${r.nickId}  ${r.depts}`));
console.log("\n== UNRESOLVED :", unresolved.length); unresolved.forEach((u) => console.log(JSON.stringify(u)));
// official sem-7 subjects with no assignment at all after mapping
const covered = new Set(); for (const [, e] of plan) for (const [d, t] of e.targets) covered.add(`${d}|${t.code}`);
for (const a of sem7) { const k = keyOf(a.departmentName ?? dn.get(a.departmentId) ?? ""); covered.add(`${k}|${a.subjectCode}`); }
console.log("\n== OFFICIAL sem-7 subjects still with no assignment:"); off.filter((o) => !covered.has(`${o.dept}|${o.code}`)).forEach((o) => console.log(o.dept, o.code, o.name));
writeFileSync("backups/r23-sem7-plan.json", JSON.stringify({ clean, split, unresolved }, null, 2));
