/**
 * READ-ONLY. Lists every teaching assignment with no `timetableSemester` (not isPast) in the matching colleges,
 * and what is connected to each: live timetable slots, draft slots, attendance sessions, marks sheets, assignment
 * requests. Writes nothing.
 * Usage: node scripts/audit-untagged-assignments.mjs [--college=<name part>,...]   (default: Vishnu Institute of Technology + Vishnu Women's University)
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const { db } = init();
console.log("READ-ONLY (nothing is written)\n");
const wanted = (opt("college") ?? "vishnu institute of technology,vishnu women").toLowerCase().split(",");
const count = async (q) => (await q.count().get()).data().count;

const out = [];
for (const c of (await db.collection("colleges").get()).docs) {
  const name = String(c.get("name") ?? "");
  if (!wanted.some((w) => name.toLowerCase().includes(w.trim()))) continue;
  const all = (await c.ref.collection("teachingAssignments").get()).docs;
  const untagged = all.filter((d) => d.get("timetableSemester") == null && !d.get("isPast"));
  console.log(`${name}: ${all.length} assignments, ${untagged.length} untagged (not past)`);
  for (const a of untagged) {
    const d = a.data();
    const [slots, att, cea, mid] = await Promise.all([
      count(c.ref.collection("timetableSlots").where("assignmentId", "==", a.id)),
      count(c.ref.collection("studentAttendance").where("assignmentId", "==", a.id)),
      count(c.ref.collection("ceaMarks").where("assignmentId", "==", a.id)),
      count(c.ref.collection("midMarksSheets").where("assignmentId", "==", a.id)),
    ]);
    const marks = await c.ref.collection("internalExamMarks").doc(a.id).get();
    const drafts = d.sectionId ? (await c.ref.collection("timetableDrafts").where("sectionId", "==", d.sectionId).get()).docs : [];
    const draftSlots = drafts.reduce((n, x) => n + (x.get("slots") ?? []).filter((s) => s.assignmentId === a.id).length, 0);
    const connected = slots + att + cea + mid + draftSlots + (marks.exists ? 1 : 0);
    out.push({ college: name, id: a.id, section: d.sectionId, dept: d.department, year: d.year, subject: `${d.subjectCode ?? ""} ${d.subjectName ?? ""}`, faculty: d.facultyName, slots, draftSlots, att, internalMarks: marks.exists, cea, mid, connected });
  }
}
console.log();
for (const r of out) console.log(`${r.connected === 0 ? "UNCONNECTED" : "CONNECTED  "} | ${r.college} | ${r.dept} y${r.year} | ${r.subject} | ${r.faculty} | id=${r.id} sec=${r.section} | slots=${r.slots} draft=${r.draftSlots} attendance=${r.att} internalMarks=${r.internalMarks} cea=${r.cea} mid=${r.mid}`);
if (!out.length) console.log("No untagged assignments.");
