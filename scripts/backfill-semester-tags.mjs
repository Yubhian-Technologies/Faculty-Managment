/**
 * Tags untagged teaching assignments (timetableSemester) and timetable slots (semester) with their course-year's
 * CURRENT semester, so they reset at that semester's end like everything else (see scripts/lib/semesterTagsCore.mjs).
 * Nothing changes on the day it runs: an untagged record already counts as current, and still does.
 *
 * Run AFTER the semester dates (Semester Start, Class-Work Start / End, Semester End) are set for the running
 * semester, and BEFORE that semester ends. Records already tagged, recorded past assignments, and course-years
 * with no semester dates are never touched.
 *
 * DRY RUN by default; --apply writes, after saving a JSON backup of every document it changes (backups/, git-ignored).
 * Idempotent: running it again after --apply finds nothing to do.
 *
 * Usage:
 *   node scripts/backfill-semester-tags.mjs [--college=<id>]           -> dry run
 *   node scripts/backfill-semester-tags.mjs [--college=<id>] --apply
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";
import { istDay, planSemesterTags } from "./lib/semesterTagsCore.mjs";

const { apply, opt } = parseArgs();
const { db } = init();
banner(apply);

const today = istDay(new Date());
const only = opt("college");
const colleges = only ? [db.collection("colleges").doc(only)] : (await db.collection("colleges").get()).docs.map((d) => d.ref);
for (const college of colleges) {
  const name = (await college.get()).data()?.name ?? college.id;
  const [timings, assignments, slots] = await Promise.all([
    college.collection("courseYearTimings").get(),
    college.collection("teachingAssignments").get(),
    college.collection("timetableSlots").get(),
  ]);
  const timingById = new Map(timings.docs.map((d) => [d.id, d.data()]));
  const docs = new Map([...assignments.docs, ...slots.docs].map((d) => [d.ref.path, d]));
  const items = [
    ...assignments.docs.map((d) => ({ id: d.ref.path, kind: "assignment", data: d.data() })),
    ...slots.docs.map((d) => ({ id: d.ref.path, kind: "slot", data: d.data() })),
  ];
  const { tag, skipped } = planSemesterTags(items, timingById, today);
  const count = (kind) => tag.filter((t) => t.kind === kind).length;
  console.log(`${name}: ${count("assignment")} teaching assignment(s) and ${count("slot")} timetable slot(s) to tag, ${skipped.length} left as they are`);
  const bySemester = new Map();
  for (const t of tag) bySemester.set(t.semester, (bySemester.get(t.semester) ?? 0) + 1);
  for (const [sem, n] of [...bySemester].sort((a, b) => a[0] - b[0])) console.log(`  Semester ${sem}: ${n}`);
  const reasons = new Map();
  for (const s of skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  for (const [r, n] of reasons) console.log(`  left: ${n} - ${r}`);
  if (!apply || tag.length === 0) continue;

  console.log(`  backup: ${writeBackup(`semester-tags-${college.id}`, tag.map((t) => ({ path: t.id, before: docs.get(t.id).data() })))}`);
  let batch = db.batch();
  let n = 0;
  const flush = async () => { if (n) { await batch.commit(); batch = db.batch(); n = 0; } };
  for (const t of tag) { batch.update(docs.get(t.id).ref, { [t.field]: t.semester }); if (++n >= 400) await flush(); }
  await flush();
  console.log("  done.");
}
