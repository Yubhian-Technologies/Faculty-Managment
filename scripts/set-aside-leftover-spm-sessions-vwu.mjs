/**
 * VWU, IT 3rd year: on 17/12/2026 P. Ravi Kumar marked SPM under two leftover per-section assignments (removed by
 * scripts/remove-leftover-elective-section-assignments-vwu.mjs): IT-C (SUBMITTED - those students' SPM is taught by
 * D. Mahalakshmi in batch SPMB2) and IT-B (a DRAFT). Only those two sessions are moved aside.
 *
 * Nothing is deleted: each session is MOVED to colleges/{c}/studentAttendanceSetAside in the same atomic batch that
 * removes it from studentAttendance, in the format of scripts/reset-section-attendance.mjs (resetRunId /
 * resetSessionId / resetAt), so that script's --restore=<runId> puts them back. The per-student tally of each touched
 * section + date is recomputed from the live SUBMITTED periods afterwards (as reset-section-attendance does).
 *
 * DRY RUN by default; --apply writes, after saving a backup to backups/.
 * Usage: node scripts/set-aside-leftover-spm-sessions-vwu.mjs [--apply]
 */
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE = "c3a1195c049c44ca9945"; // VISHNU WOMEN'S UNIVERSITY
const REMOVED_ASSIGNMENTS = ["gLqkjNhGnGfYNEVIMraJ", "sXpuXNpDl1cQKOZYASOv"]; // SPM IT-C / IT-B, P. Ravi Kumar
const DATE = "2026-12-17";

const { apply } = parseArgs();
const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(COLLEGE);
const live = college.collection("studentAttendance");
const aside = college.collection("studentAttendanceSetAside");
const tallies = college.collection("studentAttendanceTally");

const docs = [];
for (const id of REMOVED_ASSIGNMENTS) {
  if ((await college.collection("teachingAssignments").doc(id).get()).exists) {
    throw new Error(`Assignment ${id} still exists - run remove-leftover-elective-section-assignments-vwu.mjs first. Nothing written.`);
  }
  for (const d of (await live.where("assignmentId", "==", id).get()).docs) {
    if (d.get("date") !== DATE) throw new Error(`${d.id} is dated ${d.get("date")}, not ${DATE} - stopping, nothing written.`);
    docs.push(d);
  }
}
for (const d of docs) {
  const x = d.data();
  console.log(`- ${d.id} | ${x.subjectName} | section ${x.sectionId} | P${x.periodNumber} | ${x.status} | ${(x.entries ?? []).length} students | marked by ${x.facultyName ?? x.markedByName ?? "-"}`);
}
if (!docs.length) { console.log("Nothing to set aside."); process.exit(0); }
if (!apply) { console.log(`\n${docs.length} session(s) would be moved aside. Add --apply to move them.`); process.exit(0); }

const runId = `reset-${new Date().toISOString().replace(/[:.]/g, "-")}`;
console.log(`backup: ${writeBackup(`attendance-${runId}-${COLLEGE}`, docs.map((d) => ({ path: d.ref.path, data: d.data() })))}`);
console.log(`run id: ${runId}`);
await college.collection("auditLogs").add({
  collegeId: COLLEGE, action: "STUDENT_ATTENDANCE_RESET", performedBy: "maintenance-script", performedByName: "Maintenance script", targetId: runId,
  details: { runId, reason: "Marked under a leftover per-section SPM assignment (elective batches replace it)", sessions: docs.map((d) => d.id), dates: [DATE] },
  timestamp: new Date(),
});
const batch = db.batch();
for (const d of docs) {
  batch.create(aside.doc(`${d.id}__${runId}`), { ...d.data(), resetRunId: runId, resetSessionId: d.id, resetAt: new Date() });
  batch.delete(d.ref, { lastUpdateTime: d.updateTime });
}
await batch.commit();
console.log(`moved ${docs.length} session(s) aside`);

// Each touched section + date: every student's tally = what the live SUBMITTED periods say (same rule as reset-section-attendance).
let written = 0;
for (const sectionId of new Set(docs.map((d) => d.get("sectionId")))) {
  const liveDocs = (await live.where("sectionId", "==", sectionId).where("date", "==", DATE).get()).docs.map((d) => d.data());
  const students = new Set();
  for (const x of [...liveDocs, ...docs.filter((d) => d.get("sectionId") === sectionId).map((d) => d.data())]) for (const e of x.entries ?? []) students.add(e.studentId);
  const cells = new Map();
  for (const x of liveDocs) {
    if (x.status !== "SUBMITTED") continue;
    for (const e of x.entries ?? []) {
      if (e.status === "ON_DUTY") continue;
      const subjects = cells.get(e.studentId) ?? {};
      const c = (subjects[x.subjectId] ??= { h: 0, a: 0 });
      c.h += 1;
      if (e.status === "PRESENT") c.a += 1;
      cells.set(e.studentId, subjects);
    }
  }
  const ids = [...students];
  const refs = ids.map((id) => tallies.doc(`${id}_${DATE.slice(0, 7)}`));
  const snaps = refs.length ? await db.getAll(...refs) : [];
  const tb = db.batch();
  ids.forEach((id, i) => {
    const value = cells.get(id);
    if (!snaps[i].exists && !value) return;
    tb.set(refs[i], { studentId: id, month: DATE.slice(0, 7), sections: { [sectionId]: { [DATE]: value ?? FieldValue.delete() } } },
      { mergeFields: [new FieldPath("sections", sectionId, DATE), "studentId", "month"] });
    written++;
  });
  if (written) await tb.commit();
}
console.log(`student totals recomputed (${written} update(s))`);
console.log(`done. To undo: node scripts/reset-section-attendance.mjs --college=${COLLEGE} --restore=${runId} --apply`);
