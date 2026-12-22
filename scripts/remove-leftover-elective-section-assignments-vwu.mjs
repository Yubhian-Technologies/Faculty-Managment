/**
 * VWU, IT 3rd year, Semester 6 - PE-II (SPM / STM). The subjects were first given to IT-B and IT-C as plain per-section
 * assignments; later the elective was split into batches (STMB1, SPMB1, SPMB2) with their own assignments. The six
 * plain ones were never removed, so faculty saw a period per section beside the merged elective card on Mark Attendance.
 *
 * Removes those six assignments, their live timetable slots and their placements in the sections' Semester 6 drafts
 * (a republish would otherwise bring them back) - the same as the app's own delete (lib/teaching/deleteAssignment.ts),
 * under the section's guard document. Attendance sessions are NOT touched.
 *
 * DRY RUN by default; --apply writes, after saving a backup to backups/.
 * Usage: node scripts/remove-leftover-elective-section-assignments-vwu.mjs [--apply]
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE = "c3a1195c049c44ca9945"; // VISHNU WOMEN'S UNIVERSITY
const GROUP = "FSVFMcF2UFtkWRWZ1JRm"; // PE-II
const LEFTOVER = [
  "Hx0QlXUgZAyiCcPayT4N", // STM IT-B  B. Padma
  "rJXqcw4iirAypgqxOdLB", // STM IT-C  B. Padma
  "Jk0XYJjV4wJjJkwTzNQz", // SPM IT-C  D. Mahalakshmi
  "OYVfTo2fZuVfbi2PwVEB", // SPM IT-B  D. Mahalakshmi
  "gLqkjNhGnGfYNEVIMraJ", // SPM IT-C  P. Ravi Kumar
  "sXpuXNpDl1cQKOZYASOv", // SPM IT-B  P. Ravi Kumar
];
const SUBJECTS = new Set(["AyJnpdxqI1a3QrP24Rhg", "nowFRPbnofo8jrDDA3n7"]); // STM, SPM
const WRITER = "script:remove-leftover-elective-section-assignments-vwu";

const { apply } = parseArgs();
const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(COLLEGE);
const guardOf = (sectionId) => college.collection("timetableGuards").doc(`section_${sectionId}`);

// ── Gather and check ───────────────────────────────────────────────────────
const plan = [];
for (const id of LEFTOVER) {
  const snap = await college.collection("teachingAssignments").doc(id).get();
  if (!snap.exists) { console.log(`- ${id}: already gone`); continue; }
  const a = snap.data();
  // Refuse anything that is not exactly what was inspected: a plain (non-elective) current assignment of SPM / STM.
  if (!SUBJECTS.has(a.subjectId) || a.electiveGroupId || a.electiveBatch || a.isPast || !a.sectionId || a.year !== 3) {
    throw new Error(`${id} is not a plain current SPM / STM assignment of a 3rd-year section - stopping, nothing written.`);
  }
  // The section must have the elective batch assignments that replace it.
  const replacement = await college.collection("teachingAssignments").where("electiveGroupId", "==", GROUP).where("sectionId", "==", a.sectionId).get();
  if (replacement.docs.filter((d) => d.get("subjectId") === a.subjectId).length === 0) {
    throw new Error(`${id}: ${a.sectionName} has no elective batch assignment of ${a.subjectName} - stopping, nothing written.`);
  }
  const slots = (await college.collection("timetableSlots").where("assignmentId", "==", id).get()).docs;
  const sessions = (await college.collection("studentAttendance").where("assignmentId", "==", id).get()).docs;
  const requests = [
    ...(await college.collection("facultyAssignmentRequests").where("teachingAssignmentIds", "array-contains", id).get()).docs,
    ...(await college.collection("facultyAssignmentRequests").where("teachingAssignmentId", "==", id).get()).docs,
  ];
  if (requests.length) throw new Error(`${id} is linked to a faculty assignment request - stopping, nothing written.`);
  plan.push({ id, a, slots, sessions });
  console.log(`- ${id} | ${a.subjectName} | ${a.sectionName} | ${a.facultyName} | ${slots.length} live slots | attendance sessions kept: ${sessions.length}`);
}

const sectionIds = [...new Set(plan.map((p) => p.a.sectionId))];
const drafts = [];
for (const sectionId of sectionIds) {
  for (const d of (await college.collection("timetableDrafts").where("sectionId", "==", sectionId).get()).docs) {
    const n = (d.get("slots") ?? []).filter((s) => LEFTOVER.includes(s.assignmentId)).length;
    if (n > 0) { drafts.push(d); console.log(`- draft ${d.id}: ${n} placements to remove`); }
  }
}

if (plan.length === 0 && drafts.length === 0) { console.log("\nNothing to do."); process.exit(0); }
const totalSlots = plan.reduce((n, p) => n + p.slots.length, 0);
console.log(`\n${plan.length} assignments, ${totalSlots} live slots, ${drafts.length} drafts.`);
if (!apply) { console.log("Dry run - nothing written. Add --apply to remove them."); process.exit(0); }

// ── Backup, then write ─────────────────────────────────────────────────────
const backup = writeBackup("remove-leftover-elective-section-assignments-vwu", {
  collegeId: COLLEGE,
  assignments: plan.map((p) => ({ path: `colleges/${COLLEGE}/teachingAssignments/${p.id}`, data: p.a })),
  slots: plan.flatMap((p) => p.slots.map((s) => ({ path: s.ref.path, data: s.data() }))),
  drafts: drafts.map((d) => ({ path: d.ref.path, data: d.data() })),
});
console.log(`Backup: ${backup}`);

for (const p of plan) {
  const ref = college.collection("teachingAssignments").doc(p.id);
  const guard = guardOf(p.a.sectionId);
  const removed = await db.runTransaction(async (tx) => {
    await tx.get(guard);
    const [snap, slots] = await Promise.all([tx.get(ref), tx.get(college.collection("timetableSlots").where("assignmentId", "==", p.id))]);
    if (!snap.exists) return 0;
    for (const s of slots.docs) tx.delete(s.ref);
    tx.delete(ref);
    tx.set(guard, { updatedAt: new Date(), lastWriter: WRITER }, { merge: true });
    return slots.docs.length;
  });
  console.log(`removed ${p.id} (${p.a.subjectName} ${p.a.sectionName}) + ${removed} slots`);
}

for (const d of drafts) {
  await db.runTransaction(async (tx) => {
    const guard = guardOf(d.get("sectionId"));
    await tx.get(guard);
    const fresh = await tx.get(d.ref);
    const slots = fresh.get("slots") ?? [];
    const kept = slots.filter((s) => !LEFTOVER.includes(s.assignmentId));
    tx.update(d.ref, { slots: kept, updatedAt: new Date() });
    tx.set(guard, { updatedAt: new Date(), lastWriter: WRITER }, { merge: true });
    console.log(`draft ${d.id}: ${slots.length} -> ${kept.length} placements`);
  });
}
console.log("\nDone. Faculty slot lists refresh within about 70 seconds.");
