/**
 * Removes SPECIFIC teaching assignments, but only while nothing at all is linked to them (re-checked at run time):
 * no live or draft timetable slot, no attendance session, no marks (internal / CIE / Mid), not named in any
 * assignment request, and not past. Anything that fails a check is skipped and reported, never removed.
 * DRY RUN by default; --apply backs the documents up (backups/, git-ignored) and then deletes them.
 *
 * Usage: node scripts/remove-unlinked-assignments.mjs --college=<id> --ids=<id>,<id>,... [--apply]
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply, opt } = parseArgs();
const { db } = init();
banner(apply);
const collegeId = opt("college");
const ids = (opt("ids") ?? "").split(",").filter(Boolean);
if (!collegeId || !ids.length) { console.error("Need --college=<id> and --ids=<assignmentId>,..."); process.exit(1); }

const c = db.collection("colleges").doc(collegeId);
const count = async (q) => (await q.count().get()).data().count;
const requests = (await c.collection("facultyAssignmentRequests").get()).docs.map((d) => JSON.stringify(d.data()));
const drafts = (await c.collection("timetableDrafts").get()).docs;

const ok = [], skipped = [];
for (const id of ids) {
  const snap = await c.collection("teachingAssignments").doc(id).get();
  if (!snap.exists) { skipped.push(`${id}: already gone`); continue; }
  const d = snap.data();
  const why = [];
  if (d.isPast) why.push("is a recorded past assignment");
  if (d.timetableSemester != null) why.push(`is tagged semester ${d.timetableSemester}`);
  const n = {
    slots: await count(c.collection("timetableSlots").where("assignmentId", "==", id)),
    attendance: await count(c.collection("studentAttendance").where("assignmentId", "==", id)),
    cea: await count(c.collection("ceaMarks").where("assignmentId", "==", id)),
    mid: await count(c.collection("midMarksSheets").where("assignmentId", "==", id)),
    internal: (await c.collection("internalExamMarks").doc(id).get()).exists ? 1 : 0,
    drafts: drafts.filter((x) => JSON.stringify(x.data()).includes(id)).length,
    requests: requests.filter((r) => r.includes(id)).length,
  };
  for (const [k, v] of Object.entries(n)) if (v) why.push(`${v} ${k}`);
  const label = `${id}  ${d.subjectCode ?? ""} ${d.subjectName ?? ""} - ${d.facultyName ?? ""} (${d.department ?? ""} y${d.year ?? ""})`;
  if (why.length) skipped.push(`${label}: SKIPPED - ${why.join(", ")}`); else ok.push({ id, label, data: d });
}
console.log(`\nWill remove ${ok.length}:`); for (const o of ok) console.log("  ", o.label);
console.log(`\nSkipped ${skipped.length}:`); for (const s of skipped) console.log("  ", s);

if (!apply) { console.log("\nDry run only - add --apply to remove."); process.exit(0); }
if (!ok.length) process.exit(0);
console.log("\nBackup:", writeBackup(`remove-unlinked-assignments-${collegeId}`, Object.fromEntries(ok.map((o) => [`colleges/${collegeId}/teachingAssignments/${o.id}`, o.data]))));
for (let i = 0; i < ok.length; i += 400) {
  const batch = db.batch();
  for (const o of ok.slice(i, i + 400)) batch.delete(c.collection("teachingAssignments").doc(o.id));
  await batch.commit();
}
console.log(`Removed ${ok.length}.`);
