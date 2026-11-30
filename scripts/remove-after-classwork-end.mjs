/**
 * Removes what was recorded for a semester AFTER its Class-Work End: student-attendance sessions (submitted and
 * draft) and class adjustments (with their locks) dated after the cut-off and before the next semester's first
 * class day. Everything on or before the cut-off is kept. See scripts/lib/afterClassWorkCore.mjs for the rules.
 *
 * Needed once, when a semester's Class-Work End is set AFTER faculty already posted attendance for days that the
 * college says were not class days (the app kept showing those periods until the dates were set).
 *
 * Safety:
 *   - DRY RUN by default: lists what would be removed and writes nothing; --apply deletes.
 *   - --apply is REFUSED until the semester dates are set: every targeted course-year must already have the
 *     semester's Class-Work End on or before --after. Otherwise faculty would simply post the days again.
 *   - Before deleting, every document is saved to backups/ (git-ignored) so it can be put back.
 *   - Only the picked year's own sections; a session stamped with another semester is never touched.
 *   - An audit entry (SEMESTER_RECORDS_REMOVED) is written per college.
 *
 * Usage:
 *   node scripts/remove-after-classwork-end.mjs --college=<id> --year=2 --semester=3 --after=2026-11-21           -> dry run
 *   node scripts/remove-after-classwork-end.mjs --college=<id> --year=2 --semester=3 --after=2026-11-21 --apply
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";
import { planAfterClassWork, semesterWindow } from "./lib/afterClassWorkCore.mjs";

const { apply, opt } = parseArgs();
const collegeId = opt("college");
const year = Number(opt("year"));
const semester = Number(opt("semester"));
const cutoff = opt("after");
if (!collegeId || !Number.isInteger(year) || !Number.isInteger(semester) || !/^\d{4}-\d{2}-\d{2}$/.test(cutoff ?? "")) {
  console.error("Usage: node scripts/remove-after-classwork-end.mjs --college=<id> --year=<n> --semester=<n> --after=YYYY-MM-DD [--apply]");
  process.exit(1);
}
const { db } = init();
banner(apply);

const college = db.collection("colleges").doc(collegeId);
const IST_MS = 330 * 60 * 1000;
const day = (v) => { const d = v?.toDate ? v.toDate() : v instanceof Date ? v : null; return d ? new Date(d.getTime() + IST_MS).toISOString().slice(0, 10) : ""; };
const toList = (semesters) => (semesters ?? []).map((s) => ({ semester: s.semester, start: day(s.startDate), classWorkStart: day(s.classWorkStart) || day(s.startDate), classWorkEnd: day(s.classWorkEnd) || day(s.endDate), end: day(s.endDate) }));

const [timings, courses, depts, sections] = await Promise.all([
  college.collection("courseYearTimings").where("year", "==", year).get(),
  college.collection("courses").get(), college.collection("departments").get(),
  college.collection("sections").where("year", "==", year).get(),
]);
const deptName = new Map(depts.docs.map((d) => [d.id, d.data().name]));
const courseDept = new Map(courses.docs.map((c) => [c.id, deptName.get(c.data().departmentId) ?? c.id]));

const notReady = [];
const toRemove = []; // { ref, data, kind }
const lockRefs = new Map();
let sectionCount = 0;
console.log(`Year ${year}, Semester ${semester}: removing records dated after ${cutoff}\n`);
for (const t of timings.docs) {
  const w = semesterWindow(toList(t.data().semesters), semester);
  const name = courseDept.get(t.data().courseId);
  if (!w) { console.log(`${name}: Semester ${semester} is not set up - skipped`); continue; }
  const own = sections.docs.filter((s) => s.data().courseId === t.data().courseId);
  sectionCount += own.length;
  if (!own.length) continue; // no sections here (e.g. a programme with no classes yet): nothing to remove, dates don't matter
  if (w.classWorkEnd > cutoff) notReady.push(`${name} (Class-Work End is ${w.classWorkEnd})`);
  const sessions = (await Promise.all(own.map((s) => college.collection("studentAttendance").where("sectionId", "==", s.id).get()))).flat().flatMap((q) => q.docs);
  const plan = planAfterClassWork({
    cutoff, nextStart: w.nextStart, semester, sectionIds: new Set(own.map((s) => s.id)),
    sessions: sessions.map((d) => ({ id: d.id, data: d.data() })), adjustments: [],
  });
  const byId = new Map(sessions.map((d) => [d.id, d]));
  for (const s of plan.sessions) toRemove.push({ ref: byId.get(s.id).ref, data: s.data, kind: "session" });
  const submitted = plan.sessions.filter((s) => s.data.status === "SUBMITTED").length;
  console.log(`${name}: ${own.length} section(s), ${plan.sessions.length} session(s) to remove (${submitted} submitted, ${plan.sessions.length - submitted} draft) - window ${cutoff} < date < ${w.nextStart ?? "no next semester"}`);
}

// Class adjustments dated after the cut-off whose every leg is in a targeted section.
{
  const sectionIds = new Set(sections.docs.filter((s) => timings.docs.some((t) => t.data().courseId === s.data().courseId)).map((s) => s.id));
  const nextStarts = timings.docs.map((t) => semesterWindow(toList(t.data().semesters), semester)?.nextStart).filter(Boolean).sort();
  const adj = (await college.collection("classAdjustments").where("date", ">", cutoff).get()).docs;
  const plan = planAfterClassWork({ cutoff, nextStart: nextStarts[0] ?? null, semester, sectionIds, sessions: [], adjustments: adj.map((d) => ({ id: d.id, data: d.data() })) });
  const byId = new Map(adj.map((d) => [d.id, d]));
  for (const a of plan.adjustments) toRemove.push({ ref: byId.get(a.id).ref, data: a.data, kind: "adjustment" });
  for (const id of plan.lockIds) lockRefs.set(id, college.collection("classAdjustmentLocks").doc(id));
  console.log(`Class adjustments: ${plan.adjustments.length} to remove (${lockRefs.size} lock(s))`);
}
for (const [id, ref] of lockRefs) { const s = await ref.get(); if (s.exists) toRemove.push({ ref, data: s.data(), kind: "lock" }); else lockRefs.delete(id); }

const byDate = new Map();
for (const r of toRemove.filter((x) => x.kind === "session")) byDate.set(r.data.date, (byDate.get(r.data.date) ?? 0) + 1);
for (const [d, n] of [...byDate].sort()) console.log(`   ${d}: ${n} session(s)`);
console.log(`\nTotal: ${toRemove.filter((r) => r.kind === "session").length} session(s), ${toRemove.filter((r) => r.kind === "adjustment").length} adjustment(s), ${toRemove.filter((r) => r.kind === "lock").length} lock(s) across ${sectionCount} section(s).`);

if (notReady.length) {
  console.log(`\nSemester dates not set yet: ${notReady.join("; ")}.`);
  console.log(`Set Semester ${semester}'s Class-Work End to ${cutoff} or earlier (Semester Changeover) first${apply ? " - nothing was deleted." : ", then --apply."}`);
  if (apply) process.exit(1);
}
if (!apply || toRemove.length === 0) process.exit(0);

console.log(`\nbackup: ${writeBackup(`after-classwork-${collegeId}-y${year}-s${semester}`, toRemove.map((r) => ({ path: r.ref.path, kind: r.kind, data: r.data })))}`);
let batch = db.batch();
let n = 0;
const flush = async () => { if (n) { await batch.commit(); batch = db.batch(); n = 0; } };
for (const r of toRemove) { batch.delete(r.ref); if (++n >= 400) await flush(); }
await flush();
await college.collection("auditLogs").add({
  collegeId, action: "SEMESTER_RECORDS_REMOVED", performedBy: "maintenance-script", performedByName: "Maintenance script", targetId: `year${year}_sem${semester}`,
  details: { year, semester, after: cutoff, sessions: toRemove.filter((r) => r.kind === "session").length, adjustments: toRemove.filter((r) => r.kind === "adjustment").length },
  timestamp: new Date(),
});
console.log("done.");
