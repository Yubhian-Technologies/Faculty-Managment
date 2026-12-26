// VWU: CSE (AI & DS) sections and every stored copy of their name, CSD -> CAD.
//
//   node scripts/rename-vwu-csd-to-cad.mjs                 dry run (reads only)
//   node scripts/rename-vwu-csd-to-cad.mjs --spelling      dry run, plus the department spelling fix
//   node scripts/rename-vwu-csd-to-cad.mjs --apply         writes (add --spelling to include that fix)
//
// Run --apply on a holiday or Sunday. A backup of every old value is written first, outside the repository.
// History (audit logs, notifications, issued receipts, semester archives, WhatsApp runs) is left as it was.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import nextEnv from "@next/env";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const APPLY = process.argv.includes("--apply");
const SPELLING = process.argv.includes("--spelling");
const COLLEGE_ID = "c3a1195c049c44ca9945"; // Vishnu Women's University
const DEPT = "CSE[ARTIFICIAL INTELLIGENCE & DATA SCIENCE]";
const SPACED = "CSE [ARTIFICIAL INTELLIGENCE & DATA SCIENCE]";
const OLD_NAME = /^(BSM-)?CSD-([A-Z])$/;
const renamed = (v) => (typeof v === "string" && OLD_NAME.test(v) ? v.replace(OLD_NAME, "$1CAD-$2") : null);
const isDept = (v) => v === DEPT || v === SPACED;

nextEnv.loadEnvConfig(process.cwd());
initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
    clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, "\n"),
  }),
});
const db = getFirestore();
const college = db.collection("colleges").doc(COLLEGE_ID);
const col = (name) => college.collection(name);

// One entry per document: the fields to write, their old values, and the version read (a later change fails the write).
const changes = new Map();
const skipped = [];
function change(doc, field, from, to, label) {
  const key = doc.ref.path;
  if (!changes.has(key)) changes.set(key, { ref: doc.ref, version: doc.updateTime, patch: {}, before: {}, labels: [] });
  const c = changes.get(key);
  c.patch[field] = to;
  c.before[field] = from;
  c.labels.push(label);
}

const sections = (await col("sections").where("department", "==", DEPT).get()).docs;
const ownSection = new Set(sections.map((d) => d.id));
const toRename = sections.filter((d) => renamed(d.get("name")));

// A new name must not land on an existing section of the same course and year.
for (const s of toRename) {
  const next = renamed(s.get("name"));
  const clash = sections.find((o) => o.id !== s.id && o.get("name") === next && o.get("year") === s.get("year") && o.get("courseId") === s.get("courseId"));
  if (clash) throw new Error(`${next} already exists for year ${s.get("year")}. Nothing was written.`);
  change(s, "name", s.get("name"), next, "sections.name");
}

// Records that carry the name in a top-level field, beside a section id or a department.
const names = ["CSD-A", "CSD-B", "CSD-C", "BSM-CSD-A", "BSM-CSD-B", "BSM-CSD-C"];
for (const [name, field] of [
  ["students", "section"],
  ["studentFees", "section"],
  ["studentAttendance", "sectionName"],
  ["midMarksSheets", "sectionName"],
  ["teachingAssignments", "sectionName"],
  ["facultyAssignmentRequests", "sectionName"],
  ["timetableDrafts", "sectionName"],
]) {
  const snap = await col(name).where(field, "in", names).get();
  for (const d of snap.docs) {
    const x = d.data();
    const mine = x.sectionId ? ownSection.has(x.sectionId) : [x.department, x.requestingDepartment, x.secondaryDepartment].some(isDept);
    if (mine) change(d, field, x[field], renamed(x[field]), `${name}.${field}`);
    else skipped.push(`${name}/${d.id}: ${x[field]} is not tied to this department`);
  }
}

// Records that carry the name inside a list.
for (const [name, field] of [
  ["classAdjustments", "legs"],
  ["leaveRequests", "periodSubstitutions"],
  ["attendanceRecords", "classesNotPostedAtCheckOut"],
]) {
  const snap = await col(name).get();
  for (const d of snap.docs) {
    const list = d.get(field);
    if (!Array.isArray(list)) continue;
    let touched = 0;
    const next = list.map((item) => {
      const to = renamed(item?.sectionName);
      if (!to) return item;
      const mine = item.sectionId ? ownSection.has(item.sectionId) : true; // No other VWU department uses CSD.
      if (!mine) {
        skipped.push(`${name}/${d.id}: ${item.sectionName} belongs to another section id`);
        return item;
      }
      touched++;
      return { ...item, sectionName: to };
    });
    if (touched) change(d, field, list, next, `${name}.${field}`);
  }
}

// Optional: the department spelled with a space before "[".
const spellingNotes = [];
if (SPELLING) {
  const fix = (v) => (v === SPACED ? DEPT : v);
  for (const [name, field] of [
    ["semesterResults", "department"],
    ["studentFees", "department"],
    ["subjectSemesterAssignments", "departmentName"],
    ["midMarksSheets", "department"],
    ["midTimetables", "branch"],
    ["semesterResultBatches", "subDepartment"],
  ]) {
    const snap = await col(name).where(field, "==", SPACED).get();
    for (const d of snap.docs) change(d, field, SPACED, DEPT, `spelling: ${name}.${field}`);
  }
  for (const d of (await col("classAdjustments").get()).docs) {
    const departmentNames = d.get("departmentNames");
    if (departmentNames?.includes(SPACED)) change(d, "departmentNames", departmentNames, [...new Set(departmentNames.map(fix))], "spelling: classAdjustments.departmentNames");
    const legs = changes.get(d.ref.path)?.patch.legs ?? d.get("legs");
    if (legs?.some((l) => l.department === SPACED)) {
      change(d, "legs", d.get("legs"), legs.map((l) => (l.department === SPACED ? { ...l, department: DEPT } : l)), "spelling: classAdjustments.legs");
    }
  }
  const students = await col("students").where("discontinuedFrom.department", "==", SPACED).get();
  for (const d of students.docs) change(d, "discontinuedFrom.department", SPACED, DEPT, "spelling: students.discontinuedFrom");

  // Would one spelling on top of the other leave the same thing twice?
  const same = (rows, keys) => {
    const seen = new Map();
    for (const r of rows) {
      const k = keys.map((f) => String(r.get(f) ?? "")).join("|");
      seen.set(k, [...(seen.get(k) ?? []), r]);
    }
    return [...seen.values()].filter((g) => g.length > 1);
  };
  for (const [name, field, keys] of [
    ["subjectSemesterAssignments", "departmentName", ["courseId", "year", "semester", "subjectCode", "regulation"]],
    ["midTimetables", "branch", ["courseId", "year", "semester", "midNumber", "academicYear"]],
  ]) {
    const both = (await col(name).where(field, "in", [DEPT, SPACED]).get()).docs;
    const dups = same(both, keys).filter((g) => new Set(g.map((r) => r.get(field))).size > 1);
    if (dups.length) spellingNotes.push(`${name}: ${dups.length} entries exist under BOTH spellings and would become duplicates. Review them before applying.`);
  }
}

const counts = {};
for (const c of changes.values()) for (const l of new Set(c.labels)) counts[l] = (counts[l] ?? 0) + 1;

console.log(`${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}${SPELLING ? " with spelling fix" : ""}\n`);
for (const s of toRename) console.log(`  section ${s.get("name")} -> ${renamed(s.get("name"))} (year ${s.get("year")})`);
console.log("\nDocuments to change:");
console.table(counts);
console.log(`Total documents: ${changes.size}`);
if (spellingNotes.length) console.log(`\n${spellingNotes.join("\n")}`);
if (skipped.length) console.log(`\nLeft as they are (${skipped.length}):\n  ${skipped.slice(0, 30).join("\n  ")}`);

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.resolve(process.cwd(), "..", "db-backups");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `vwu-csd-to-cad-${APPLY ? "backup" : "dryrun"}-${stamp}.json`);
fs.writeFileSync(outFile, JSON.stringify([...changes.values()].map((c) => ({ path: c.ref.path, before: c.before, after: c.patch })), null, 1));
console.log(`\n${APPLY ? "Backup" : "Full list"}: ${outFile}`);

if (!APPLY) process.exit(0);

const all = [...changes.values()];
for (let i = 0; i < all.length; i += 400) {
  const batch = db.batch();
  for (const c of all.slice(i, i + 400)) batch.update(c.ref, c.patch, { lastUpdateTime: c.version });
  await batch.commit();
  console.log(`written ${Math.min(i + 400, all.length)} of ${all.length}`);
}
// Register the new names, so a second section with the same name is refused (lib/sections/sectionKeys.ts).
for (const s of toRename) {
  const x = s.data();
  const raw = [x.department, x.courseId ?? "", String(Number(x.year)), renamed(x.name), x.secondaryDepartments?.[0] ?? ""].map((p) => String(p).trim().toLowerCase()).join("|");
  await col("sectionKeys").doc(createHash("sha256").update(raw).digest("hex").slice(0, 40)).set({ sectionId: s.id, updatedAt: new Date() });
}
console.log("Done.");
process.exit(0);
