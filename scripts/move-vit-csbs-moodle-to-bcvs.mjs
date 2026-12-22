/**
 * One-off: VIT CSBS I Year (CSBS-A) should have only the BCVS Lab, not the MOODLE Lab.
 *   1. attendanceBroughtForward: the MOODLE lab row becomes BCVS Lab (held / attended unchanged)
 *   2. delete the old MOODLE teaching assignments
 *   3. delete the MOODLE lab batch setting
 *   4. delete the CSBS Year 1 MOODLE curriculum entries (Sem 1 and Sem 2)
 * Master subjects, other branches, request history and drafts are not touched.
 *
 * DRY RUN by default; --apply writes (one atomic batch, backup first). Idempotent.
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply } = parseArgs();
const { db } = init();
banner(apply);

const col = db.collection("colleges").doc("fffeab8b168a4b449dea");
const SECTION = "qGQ4CFKuERGk89zBgnBu";
const DEPT = "SiniyiUpv7Kk9zv8YAc1";
const BCVS = "eQReFh6ogbYdKIGWTkps";
const OLD = "sub_tIzZ2SwRAfrxLnC2Dpsj_ENG_LAB"; // teaching + brought forward
const CURRICULUM = "cs_ce05b5677e16e55abb08632e";
const MOODLE = [OLD, CURRICULUM];

// Refuse if anything live was recorded under MOODLE in this section since the check.
for (const name of ["studentAttendance", "timetableSlots"]) {
  const snap = await col.collection(name).where("sectionId", "==", SECTION).get();
  const hits = snap.docs.filter((d) => MOODLE.includes(d.data().subjectId));
  if (hits.length) throw new Error(`${name}: ${hits.length} MOODLE record(s) now exist - stopping, nothing written.`);
}

const batch = db.batch();
const backup = {};
const keep = (d) => { backup[d.ref.path] = d.data(); };

let rows = 0, held = 0, attended = 0;
const bf = await col.collection("attendanceBroughtForward").where("sectionId", "==", SECTION).get();
for (const d of bf.docs) {
  const list = d.data().rows ?? [];
  const old = list.find((r) => r.subjectId === OLD);
  if (!old) continue;
  if (list.some((r) => r.subjectId === BCVS)) throw new Error(`${d.id} already has a BCVS row - stopping, nothing written.`);
  keep(d);
  rows++; held += old.held; attended += old.attended;
  batch.update(d.ref, {
    rows: list.map((r) => (r === old ? { ...r, subjectId: BCVS, key: BCVS, name: "Business communication and value science lab-1", code: "BCVS LAB" } : r)),
  }, { lastUpdateTime: d.updateTime });
}
console.log(`1. brought forward: ${rows} students move to BCVS Lab (${attended} attended of ${held} held)`);

const remove = (label, docs) => {
  for (const d of docs) { keep(d); batch.delete(d.ref, { lastUpdateTime: d.updateTime }); }
  console.log(`${label}: delete ${docs.length}`);
  for (const d of docs) console.log(`     ${d.id}  ${d.data().facultyName ?? ""} ${d.data().subjectName ?? d.data().name ?? ""}`);
};
const asg = await col.collection("teachingAssignments").where("sectionId", "==", SECTION).get();
remove("2. teaching assignments", asg.docs.filter((d) => d.data().subjectId === OLD));
const lab = await col.collection("sectionLabBatchSettings").doc(`${SECTION}_${OLD}`).get();
remove("3. lab batch setting", lab.exists ? [lab] : []);
const cur = await db.getAll(...[1, 2].map((s) => col.collection("subjectSemesterAssignments").doc(`${CURRICULUM}_${DEPT}_${s}`)));
remove("4. curriculum entries", cur.filter((d) => d.exists));

const total = Object.keys(backup).length;
if (!total) console.log("\nNothing to do.");
else if (!apply) console.log(`\n${total} documents would change.`);
else {
  console.log(`\nBackup: ${writeBackup("vit-csbs-moodle-to-bcvs", backup)}`);
  await batch.commit();
  console.log(`Done: ${total} documents changed.`);
}
