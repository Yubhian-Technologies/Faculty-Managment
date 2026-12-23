/**
 * VWU, IT 3rd year, Semester 6, PE-II: batch SPMB1 (P. Ravi Kumar, Software Project Management) has 72 students but its
 * assignments and timetable periods exist only in IT-A and IT-B. 14 of its students now sit in IT-C (moved after the
 * batch was assigned), so the elective's Mark Attendance list drops them (58 of 72 shown).
 *
 * Gives SPMB1 what open-elective-batches POST + timetable-slots POST give a batch for a section it sits in:
 *   - the batch's IT-C teaching assignment (same shape as its IT-B one, id elective_<group>_s6_SPMB1_<IT-C section id>);
 *   - the batch's five elective timetable slots in IT-C, copied from its IT-B ones (same day / period / tags);
 *   - the batch's teaching-load row section label ("... IT-A + IT-B + IT-C").
 * Refuses to write if an IT-C cell of the batch holds anything but an elective slot. Nothing existing is overwritten.
 *
 * DRY RUN by default; --apply writes, after saving a backup to backups/ (the documents created, and the load row as it was).
 * Usage: node scripts/add-spmb1-it-c-vwu.mjs [--apply]
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE = "c3a1195c049c44ca9945"; // VISHNU WOMEN'S UNIVERSITY
const GROUP = "FSVFMcF2UFtkWRWZ1JRm"; // PE-II
const BATCH = "SPMB1";
const IT_B = "NH2gP2zm7zhBx7hlj4cO";
const IT_C = "WVhH9afL8LKxV95XuWMM";
const WRITER = "script:add-spmb1-it-c-vwu";

const { apply } = parseArgs();
const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(COLLEGE);
const assignmentsCol = college.collection("teachingAssignments");
const slotsCol = college.collection("timetableSlots");
const newId = `elective_${GROUP}_s6_${BATCH}_${IT_C}`;
const loadId = `elective_${GROUP}_s6_${BATCH}_load`;

const [templateSnap, existing, loadSnap, itC] = await Promise.all([
  assignmentsCol.doc(`elective_${GROUP}_s6_${BATCH}_${IT_B}`).get(),
  assignmentsCol.doc(newId).get(),
  assignmentsCol.doc(loadId).get(),
  college.collection("sections").doc(IT_C).get(),
]);
if (!templateSnap.exists || !loadSnap.exists || !itC.exists) throw new Error("The SPMB1 IT-B assignment, its load row or the IT-C section is missing - stopping, nothing written.");
if (existing.exists) { console.log(`${newId} already exists - nothing to do.`); process.exit(0); }
const t = templateSnap.data();
if (t.electiveBatch !== BATCH || t.electiveGroupId !== GROUP || t.timetableSemester !== 6) throw new Error("Template assignment is not SPMB1 / PE-II / semester 6 - stopping.");
const sec = itC.data();
if (sec.courseId !== t.courseId || sec.department !== t.department || sec.year !== t.year) throw new Error("IT-C does not match the batch's course / department / year - stopping.");

// The batch's IT-B slots are the pattern; the IT-C cells they land on must hold electives only.
const batchSlots = (await slotsCol.where("assignmentId", "==", templateSnap.id).get()).docs;
if (batchSlots.length === 0) throw new Error("The SPMB1 IT-B assignment has no timetable slots to copy - stopping.");
const cSlots = (await slotsCol.where("sectionId", "==", IT_C).get()).docs.filter((d) => d.get("semester") === 6);
const newSlots = [];
for (const s of batchSlots) {
  const x = s.data();
  const inCell = cSlots.filter((d) => d.get("day") === x.day && d.get("periodNumber") === x.periodNumber);
  const foreign = inCell.filter((d) => !(d.get("electiveGroupId") === GROUP && d.get("electiveBatch")));
  if (foreign.length) throw new Error(`IT-C ${x.day} P${x.periodNumber} holds a non-elective slot (${foreign.map((d) => d.get("subjectName")).join(", ")}) - stopping, nothing written.`);
  if (inCell.some((d) => d.get("electiveBatch") === BATCH)) throw new Error(`IT-C ${x.day} P${x.periodNumber} already has ${BATCH} - stopping.`);
  newSlots.push({ ref: slotsCol.doc(), data: { ...x, assignmentId: newId, sectionId: IT_C, createdAt: new Date(), updatedAt: new Date() }, cell: `${x.day} P${x.periodNumber}`, withBatches: inCell.map((d) => d.get("electiveBatch")).join(" + ") });
}

const newAssignment = { ...t, sectionId: IT_C, sectionName: sec.name, createdAt: new Date(), updatedAt: new Date() };
const load = loadSnap.data();
const newLabel = "INFORMATION TECHNOLOGY IT-A + IT-B + IT-C";

console.log(`Assignment to create: ${newId}  (${t.facultyName}, ${t.subjectName}, ${sec.name})`);
for (const s of newSlots) console.log(`  slot ${s.cell}  (shares the cell with: ${s.withBatches || "nothing"})`);
console.log(`Load row "${loadId}": section "${load.section}" -> "${newLabel}"`);
if (!apply) { console.log("\nDry run - nothing written. Add --apply to write."); process.exit(0); }

console.log(`backup: ${writeBackup("add-spmb1-it-c-vwu", {
  created: [{ path: assignmentsCol.doc(newId).path, data: newAssignment }, ...newSlots.map((s) => ({ path: s.ref.path, data: s.data }))],
  loadRowBefore: { path: loadSnap.ref.path, data: load },
})}`);

// Under the section's guard document, like the app's own writes (lib/timetable/guards.ts).
const guard = college.collection("timetableGuards").doc(`section_${IT_C}`);
await db.runTransaction(async (tx) => {
  await tx.get(guard);
  if ((await tx.get(assignmentsCol.doc(newId))).exists) throw new Error("Created meanwhile - stopping.");
  tx.set(assignmentsCol.doc(newId), newAssignment);
  for (const s of newSlots) tx.set(s.ref, s.data);
  tx.update(loadSnap.ref, { section: newLabel, updatedAt: new Date() });
  tx.set(guard, { updatedAt: new Date(), lastWriter: WRITER }, { merge: true });
});
console.log(`created ${newId} + ${newSlots.length} slots; load row updated. Faculty slot lists refresh within about 70 seconds.`);
