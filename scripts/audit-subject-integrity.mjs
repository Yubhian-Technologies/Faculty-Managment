/**
 * READ-ONLY REPORT. Measures how much live data the Subjects hardening plan (PR 2 and PR 3) would touch, so each
 * fix can be sized before it is written. It writes NOTHING to Firestore; it saves one CSV per college into the
 * repo-root backups/ folder (git-ignored).
 *
 * It looks for four things, per college:
 *   1. DELETABLE WITH HISTORY  - a master subject that no semester copy / teaching assignment / timetable slot refers
 *      to (so SubjectMasterService.remove would delete it) but that still has attendance, internal marks, Mid
 *      question banks or course outcomes. Deleting it would strand that history.
 *   2. COPY DIFFERS FROM MASTER - a semester copy whose L / T / P hours or credits differ from its master subject.
 *      These are either a department's own override or drift; either way the next master edit overwrites them.
 *   3. TEACHING HOURS DISAGREE  - a teaching assignment whose hoursPerWeek differs from its semester copy's.
 *   4. ORPHAN SATELLITES        - a syllabus / course outcomes / CIE plan / Mid unit split whose subject is gone.
 *
 * Usage:
 *   node scripts/audit-subject-integrity.mjs                  -> every college
 *   node scripts/audit-subject-integrity.mjs --college=<id>   -> one college (VIT or VWU)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const { db } = init();
console.log("READ-ONLY subject integrity audit (nothing is written to the database)\n");

const csv = (cells) => cells.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",");
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "backups");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

// Collections that carry a flat `subjectId` and hold real history (the rename job walks the same list).
const HISTORY = ["studentAttendance", "internalExamMarks", "midQuestionBanks", "subjectOutcomes"];
// Collections keyed by the subject's own document id.
const KEYED_BY_SUBJECT = ["subjectSyllabus", "ceaPlans", "midBankSubjectSplits"];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const hoursOf = (x) => [num(x.lectureHours), num(x.tutorialHours), num(x.practicalHours)];
const same = (a, b) => a.every((v, i) => v === b[i]);

const only = opt("college");
const colleges = only ? [db.collection("colleges").doc(only)] : (await db.collection("colleges").get()).docs.map((d) => d.ref);
const totals = { withHistory: 0, differ: 0, teachDisagree: 0, orphans: 0 };

for (const college of colleges) {
  const name = (await college.get()).data()?.name ?? college.id;
  console.log(`=== ${name} (${college.id})`);
  const [subjects, instances, tas, slots] = await Promise.all([
    college.collection("subjects").get(),
    college.collection("subjectSemesterAssignments").get(),
    college.collection("teachingAssignments").select("subjectId", "hoursPerWeek", "isPast", "departmentId", "timetableSemester", "semester", "year", "sectionName").get(),
    college.collection("timetableSlots").select("subjectId").get(),
  ]);
  const master = new Map(subjects.docs.map((d) => [d.id, d.data()]));
  const referenced = new Set([
    ...instances.docs.map((d) => d.get("subjectId")),
    ...tas.docs.map((d) => d.get("subjectId")),
    ...slots.docs.map((d) => d.get("subjectId")),
  ].filter(Boolean));

  const rows = [csv(["check", "subjectId", "code", "name", "detail"])];
  const add = (check, id, m, detail) => rows.push(csv([check, id, m?.code ?? "", m?.name ?? "", detail]));

  // 1. deletable, yet with history
  let withHistory = 0;
  for (const [id, m] of master) {
    if (referenced.has(id)) continue; // remove() would refuse these already
    const hits = [];
    for (const col of HISTORY) {
      const snap = await college.collection(col).where("subjectId", "==", id).limit(1).get();
      if (!snap.empty) hits.push(col);
    }
    if (hits.length) { withHistory++; add("DELETABLE_WITH_HISTORY", id, m, hits.join(" + ")); }
  }

  // 2. semester copy vs master, 3. teaching assignment vs copy
  let differ = 0, teachDisagree = 0;
  const copyHours = new Map(); // `${subjectId}|${departmentId}|${semester}` -> hoursPerWeek
  for (const d of instances.docs) {
    const x = d.data();
    const m = master.get(x.subjectId);
    copyHours.set(`${x.subjectId}|${x.departmentId}|${x.semester}`, num(x.hoursPerWeek));
    if (!m) continue;
    const diffs = [];
    if (!same(hoursOf(x), hoursOf(m))) diffs.push(`L-T-P ${hoursOf(x).join("-")} (copy) vs ${hoursOf(m).join("-")} (master)`);
    if (num(x.credits) !== num(m.credits)) diffs.push(`credits ${num(x.credits)} (copy) vs ${num(m.credits)} (master)`);
    if (diffs.length) { differ++; add("COPY_DIFFERS_FROM_MASTER", x.subjectId, m, `${x.departmentName ?? x.departmentId} sem ${x.semester}: ${diffs.join("; ")}`); }
  }
  for (const d of tas.docs) {
    const x = d.data();
    if (x.isPast) continue;
    const sem = x.timetableSemester ?? x.semester;
    const copy = copyHours.get(`${x.subjectId}|${x.departmentId}|${sem}`);
    if (copy != null && num(x.hoursPerWeek) !== copy) {
      teachDisagree++;
      add("TEACHING_HOURS_DISAGREE", x.subjectId, master.get(x.subjectId), `section ${x.sectionName ?? ""} sem ${sem}: teaching ${num(x.hoursPerWeek)} vs copy ${copy}`);
    }
  }

  // 4. satellites whose subject no longer exists
  let orphans = 0;
  for (const col of KEYED_BY_SUBJECT) {
    for (const d of (await college.collection(col).select().get()).docs) {
      if (!master.has(d.id)) { orphans++; add("ORPHAN_SATELLITE", d.id, null, col); }
    }
  }

  const file = join(outDir, `subject-integrity-${college.id}-${stamp}.csv`);
  writeFileSync(file, rows.join("\n"));
  console.log(`  subjects ${master.size} | copies ${instances.size} | teaching assignments ${tas.size}`);
  console.log(`  deletable but with history : ${withHistory}`);
  console.log(`  copy differs from master   : ${differ}`);
  console.log(`  teaching hours disagree    : ${teachDisagree}`);
  console.log(`  orphan satellites          : ${orphans}`);
  console.log(`  report: ${file}\n`);
  totals.withHistory += withHistory; totals.differ += differ; totals.teachDisagree += teachDisagree; totals.orphans += orphans;
}

console.log("TOTAL", totals);
console.log("Nothing was changed. Use the counts above to size PR 2 (copies / hours) and PR 3 (history on delete).");
