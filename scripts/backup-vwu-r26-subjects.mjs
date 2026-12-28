/**
 * READ-ONLY backup of everything the VWU R26 Semester 1 subject update can touch (sync-vwu-r26-sem1-subjects.mts):
 * the subject catalogue, its code locks and semester assignments, departments, courses, R26 teaching assignments and
 * timetable periods, and every record that keeps a copy of a subject being renamed.
 *
 *   node scripts/backup-vwu-r26-subjects.mjs
 *
 * Writes backups/vwu-r26-sem1-<time>.json (values encoded by lib/dumpCodec.mjs, so it can be restored exactly).
 */
import { init, writeBackup } from "./lib/scriptKit.mjs";
import { encode } from "./lib/dumpCodec.mjs";

const COLLEGE = "c3a1195c049c44ca9945"; // Vishnu Women's University
const RENAMED_CODES = ["UG26BS1P07", "UG26BS1P08"];

const { db } = init();
const college = db.collection("colleges").doc(COLLEGE);
const docs = new Map(); // path -> data
const keep = (snaps) => { for (const d of snaps) if (d.exists) docs.set(d.ref.path, encode(d.data())); };
const all = async (name) => (await college.collection(name).get()).docs;

for (const name of ["subjects", "subjectKeys", "subjectSemesterAssignments", "departments", "courses"]) keep(await all(name));

const r26 = (await college.collection("subjects").where("regulation", "==", "R26").get()).docs;
for (let i = 0; i < r26.length; i += 30) {
  const ids = r26.slice(i, i + 30).map((d) => d.id);
  for (const name of ["teachingAssignments", "timetableSlots"]) keep((await college.collection(name).where("subjectId", "in", ids).get()).docs);
}

const renamed = r26.filter((d) => RENAMED_CODES.includes(d.get("code")));
if (renamed.length !== RENAMED_CODES.length) throw new Error(`Expected ${RENAMED_CODES.length} subjects to rename, found ${renamed.length}.`);
const ids = renamed.map((d) => d.id);
const mentions = (d) => { const text = JSON.stringify(d.data()); return ids.some((id) => text.includes(id)); };

// Records that carry the subject's id in a field.
for (const name of ["facultyAssignmentRequests", "labAttendanceAllocations", "studentAttendance", "internalExamMarks", "subjectOutcomes", "midBankAssignments", "midQuestionBanks"]) {
  keep((await college.collection(name).where("subjectId", "in", ids).get()).docs);
}
// Records that carry it inside an array.
for (const name of ["timetableDrafts", "examMarksCategories", "midTimetables", "facultyAssignedModules", "semesterResults"]) keep((await all(name)).filter(mentions));
// One document per subject.
for (const name of ["midBankSubjectSplits", "subjectSyllabus"]) keep(await db.getAll(...ids.map((id) => college.collection(name).doc(id))));
// Per-student mentoring copies.
const mentoring = (await db.collectionGroup("mentoringSemesters").get()).docs.filter((d) => d.ref.path.startsWith(`colleges/${COLLEGE}/`));
keep(mentoring.filter(mentions));

const out = [...docs].map(([path, data]) => ({ path, data }));
const counts = {};
for (const { path } of out) { const name = path.split("/").at(-2); counts[name] = (counts[name] ?? 0) + 1; }
console.log(counts);
console.log(`${out.length} documents -> ${writeBackup("vwu-r26-sem1", out)}`);
