/**
 * YEC, EEE Year 2: Semester 4 is tagged academicYear "2025-26" but its slots / assignments run in "2026-27",
 * so classRunsOn drops every period and faculty see no timetable. Sets Sem 4's academicYear to 2026-27 (dates untouched).
 *
 *   node scripts/fix-yec-eee-sem4-academic-year.mjs          -> dry run
 *   node scripts/fix-yec-eee-sem4-academic-year.mjs --apply  -> backup, then write
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE_ID = "6657e7f7107d44fe87ea"; // Yubhian Engineering College
const DOC_ID = "MVgB51edAuqg9deqAeUp_year2"; // EEE B.Tech, Year 2
const SEM = 4, FROM = "2025-26", TO = "2026-27";
const { apply } = parseArgs();
const { db } = init();
banner(apply);

const ref = db.collection("colleges").doc(COLLEGE_ID).collection("courseYearTimings").doc(DOC_ID);
const snap = await ref.get();
if (!snap.exists) { console.log("Timing document not found."); process.exit(1); }
const data = snap.data();
const semesters = data.semesters ?? [];
const target = semesters.find((s) => s.semester === SEM);
if (!target) { console.log(`Semester ${SEM} not found.`); process.exit(1); }
console.log(`Semester ${SEM} academicYear: ${target.academicYear}`);
if (target.academicYear === TO) { console.log("Already set - nothing to do."); process.exit(0); }
if (target.academicYear !== FROM) { console.log(`Expected ${FROM}; leaving it alone.`); process.exit(1); }
console.log(`Would set it to ${TO}.`);
if (!apply) process.exit(0);

console.log("Backup:", writeBackup("yec-eee-year2-timing", { id: snap.id, ...data }));
await ref.update({ semesters: semesters.map((s) => (s.semester === SEM ? { ...s, academicYear: TO } : s)) });
console.log("Done.");
