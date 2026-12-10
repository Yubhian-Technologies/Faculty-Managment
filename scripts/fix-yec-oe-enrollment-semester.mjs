/**
 * YEC, EEE Year 2: the OE-I enrollments were saved under semester 2 but the class runs in semester 4
 * (EEE Year 2 = semesters 3-4), so faculty rosters (which filter by semester) came up empty.
 * Moves them from semester 2 to 4: the doc id carries the semester, so each is recreated and the old one deleted.
 * Skips (and reports) a student who already has a semester-4 enrollment. Idempotent.
 *
 *   node scripts/fix-yec-oe-enrollment-semester.mjs            -> dry run
 *   node scripts/fix-yec-oe-enrollment-semester.mjs --apply    -> backup, then write
 */
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE_ID = "6657e7f7107d44fe87ea"; // Yubhian Engineering College
const GROUP_ID = "ivejjcYvEPo9C3PCMRWR"; // OE-I
const FROM = 2, TO = 4, YEAR = 2, AY = "2026-27";
const { apply } = parseArgs();
const { db } = init();
banner(apply);

const col = db.collection("colleges").doc(COLLEGE_ID).collection("openElectiveEnrollments");
const old = (await col.where("groupId", "==", GROUP_ID).where("academicYear", "==", AY).where("semester", "==", FROM).where("year", "==", YEAR).get()).docs;
console.log(`${old.length} enrollment(s) in semester ${FROM}`);

const moves = [];
for (const d of old) {
  const x = d.data();
  const newRef = col.doc(`${GROUP_ID}__${AY}__s${TO}__${x.studentId}`);
  if ((await newRef.get()).exists) { console.log(`  skip ${x.rollNumber}: already has a semester ${TO} enrollment`); continue; }
  moves.push({ oldRef: d.ref, newRef, before: x, data: { ...x, semester: TO } });
}
console.log(`${moves.length} to move to semester ${TO}`);
if (!apply || !moves.length) process.exit(0);

console.log("Backup:", writeBackup("yec-oe-enrollments", moves.map((m) => ({ id: m.oldRef.id, ...m.before }))));
for (let i = 0; i < moves.length; i += 200) {
  const b = db.batch();
  for (const m of moves.slice(i, i + 200)) { b.set(m.newRef, m.data); b.delete(m.oldRef); }
  await b.commit();
}
console.log("Done.");
