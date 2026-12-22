/**
 * Resets posted student attendance of some sections on some dates, so it can be posted again (e.g. after students
 * were shuffled between sections and the classes had been marked against the old lists).
 *
 * Nothing is deleted: each session (submitted and draft) is MOVED to colleges/{c}/studentAttendanceSetAside, in the
 * same atomic batch that removes it from studentAttendance, and --restore=<runId> moves it back.
 *
 * The per-student tally (studentAttendanceTally, see src/lib/studentAttendance/dayTally.ts) is recomputed for every
 * section + date touched, after a reset and after a restore. Recomputing is idempotent, so re-running the same
 * command finishes a run that stopped half way.
 *
 * DRY RUN by default; --apply writes (after saving a JSON backup to backups/).
 *
 * Usage:
 *   node scripts/reset-section-attendance.mjs --college=<id> --year=3 --department="INFORMATION TECHNOLOGY" \
 *        --sections=IT-A,IT-B,IT-C --dates=10/12/2026-12/12/2026,15/12/2026            -> dry run
 *   ... --apply                                                                        -> reset
 *   node scripts/reset-section-attendance.mjs --college=<id> --restore=<runId> --apply  -> undo a reset
 *
 * --dates takes DD/MM/YYYY, comma separated; a-b is a range including both ends.
 */
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply, opt } = parseArgs();
const fail = (msg) => { console.error(msg); process.exit(1); };
const collegeId = opt("college") ?? fail("--college=<id> is required");
const restoreId = opt("restore");

function toIso(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim()) ?? fail(`Bad date "${s}" - use DD/MM/YYYY`);
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) fail(`"${s}" is not a real date`);
  return iso;
}
function parseDates(text) {
  const out = new Set();
  for (const part of text.split(",")) {
    const [a, b = a, extra] = part.split("-");
    if (extra !== undefined) fail(`Bad date range "${part}"`);
    const from = toIso(a), to = toIso(b);
    if (from > to) fail(`Range "${part}" ends before it starts`);
    for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      out.add(d.toISOString().slice(0, 10));
      if (out.size > 366) fail("More than a year of dates - check --dates");
    }
  }
  return out;
}
const dmy = (iso) => iso.split("-").reverse().join("/");

const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(collegeId);
const live = college.collection("studentAttendance");
const aside = college.collection("studentAttendanceSetAside");
const collegeSnap = await college.get();
if (!collegeSnap.exists) fail(`College ${collegeId} not found`);
console.log(`College: ${collegeSnap.data().name}\n`);

const tallies = college.collection("studentAttendanceTally");

/** Sets each student's tally for every touched section + date to what the live SUBMITTED periods say (none = removed). */
async function rebuildTally(touched) {
  let written = 0;
  for (const [sectionId, days] of touched) {
    const liveDocs = (await live.where("sectionId", "==", sectionId).get()).docs.map((d) => d.data());
    const asideDocs = (await aside.where("sectionId", "==", sectionId).get()).docs.map((d) => d.data());
    for (const date of days) {
      const students = new Set();
      for (const x of [...liveDocs, ...asideDocs]) if (x.date === date) for (const e of x.entries ?? []) students.add(e.studentId);
      const cells = new Map();
      for (const x of liveDocs) {
        if (x.date !== date || x.status !== "SUBMITTED") continue;
        const marks = new Map((x.entries ?? []).map((e) => [e.studentId, e.status]));
        for (const [id, mark] of marks) {
          if (mark === "ON_DUTY") continue;
          const subjects = cells.get(id) ?? {};
          const c = (subjects[x.subjectId] ??= { h: 0, a: 0 });
          c.h += 1;
          if (mark === "PRESENT") c.a += 1;
          cells.set(id, subjects);
        }
      }
      const refs = [...students].map((id) => tallies.doc(`${id}_${date.slice(0, 7)}`));
      if (!refs.length) continue;
      const snaps = await db.getAll(...refs);
      let batch = db.batch(), n = 0;
      for (const [i, id] of [...students].entries()) {
        const value = cells.get(id);
        if (!snaps[i].exists && !value) continue;
        batch.set(refs[i], { studentId: id, month: date.slice(0, 7), sections: { [sectionId]: { [date]: value ?? FieldValue.delete() } } },
          { mergeFields: [new FieldPath("sections", sectionId, date), "studentId", "month"] });
        written++;
        if (++n >= 400) { await batch.commit(); batch = db.batch(); n = 0; }
      }
      if (n) await batch.commit();
    }
  }
  console.log(`  student totals recomputed (${written} update(s))`);
}

async function commitPairs(pairs) {
  for (let i = 0; i < pairs.length; i += 100) {
    const batch = db.batch();
    for (const p of pairs.slice(i, i + 100)) {
      batch.create(p.to, p.data);
      batch.delete(p.from, { lastUpdateTime: p.updateTime });
    }
    await batch.commit();
    console.log(`  ${Math.min(i + 100, pairs.length)} / ${pairs.length}`);
  }
}
const audit = (action, details) => college.collection("auditLogs").add({
  collegeId, action, performedBy: "maintenance-script", performedByName: "Maintenance script", targetId: details.runId, details, timestamp: new Date(),
});

if (restoreId) {
  const docs = (await aside.where("resetRunId", "==", restoreId).get()).docs;
  if (!docs.length) fail(`Nothing set aside under run ${restoreId}`);
  const pairs = [];
  const touched = new Map();
  let reposted = 0;
  for (const d of docs) {
    touched.set(d.data().sectionId, (touched.get(d.data().sectionId) ?? new Set()).add(d.data().date));
    const { resetRunId, resetSessionId, resetAt, ...data } = d.data();
    const to = live.doc(resetSessionId);
    if ((await to.get()).exists) { reposted++; continue; }
    pairs.push({ from: d.ref, to, data, updateTime: d.updateTime });
  }
  console.log(`${pairs.length} period(s) to put back; ${reposted} left aside because that period was posted again since.`);
  if (!apply || !pairs.length) process.exit(0);
  await commitPairs(pairs);
  await rebuildTally(touched);
  await audit("STUDENT_ATTENDANCE_RESET_UNDONE", { runId: restoreId, restored: pairs.length, reposted });
  console.log("done.");
  process.exit(0);
}

const year = Number(opt("year"));
const department = opt("department");
const names = (opt("sections") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!Number.isInteger(year) || !department || !names.length || !opt("dates")) fail("--year, --department, --sections and --dates are required");
const dates = parseDates(opt("dates"));

const all = (await college.collection("sections").where("year", "==", year).get()).docs.filter((s) => s.data().department === department);
const sections = names.map((n) => {
  const found = all.filter((s) => s.data().name === n);
  if (found.length !== 1) fail(`Section "${n}" matched ${found.length} sections in ${department}, year ${year}`);
  return found[0];
});

const runId = `reset-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const pairs = [];
let submitted = 0, drafts = 0;
for (const s of sections) {
  const docs = (await live.where("sectionId", "==", s.id).get()).docs.filter((d) => dates.has(d.data().date));
  const byDate = new Map();
  for (const d of docs) {
    const c = byDate.get(d.data().date) ?? { submitted: 0, draft: 0 };
    if (d.data().status === "SUBMITTED") { c.submitted++; submitted++; } else { c.draft++; drafts++; }
    byDate.set(d.data().date, c);
    pairs.push({ from: d.ref, to: aside.doc(`${d.id}__${runId}`), data: { ...d.data(), resetRunId: runId, resetSessionId: d.id, resetAt: new Date() }, raw: d.data(), updateTime: d.updateTime });
  }
  console.log(`${s.data().name}`);
  if (!byDate.size) console.log("   nothing posted on these dates");
  for (const [date, c] of [...byDate].sort()) console.log(`   ${dmy(date)}  ${c.submitted} posted${c.draft ? `, ${c.draft} draft` : ""}`);
}
console.log(`\nTotal: ${submitted} posted period(s) and ${drafts} draft(s) to reset.`);
if (!apply) process.exit(0);
const touched = new Map(sections.map((s) => [s.id, dates]));
if (!pairs.length) { await rebuildTally(touched); process.exit(0); }

console.log(`backup: ${writeBackup(`attendance-${runId}-${collegeId}`, pairs.map((p) => ({ path: p.from.path, data: p.raw })))}`);
// Written before the move, so a run that stops half way can still be undone with this id.
console.log(`run id: ${runId}`);
await audit("STUDENT_ATTENDANCE_RESET", { runId, department, year, sections: names, dates: [...dates].sort(), submitted, drafts });
await commitPairs(pairs);
await rebuildTally(touched);
console.log(`done. To undo: node scripts/reset-section-attendance.mjs --college=${collegeId} --restore=${runId} --apply`);
