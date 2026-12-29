// READ-ONLY. Lists records filed under a section (by sectionId) whose department, year or course no longer matches the
// section's - what a section move made before the move engine (lib/sections/sectionRelocate.ts) could leave behind.
// Writes nothing. A record that legitimately belongs to another department (a shared first year) may be listed too.
//   node scripts/audit-section-strays.mjs [collegeId]        (FIREBASE_ADMIN_* from .env)
import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

for (const file of [".env", ".env.local"]) {
  try {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
  } catch { /* that file is optional */ }
}

initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
    clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_ADMIN_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }),
});
const db = getFirestore();

const COLLECTIONS = [
  "teachingAssignments", "facultyAssignmentRequests", "timetableDrafts", "timetableSlots", "counsellingPeriods",
  "studentAttendance", "studentAttendanceSetAside", "crtAttendance", "attendanceBroughtForward", "midMarksSheets",
  "ceaMarks", "internalExamMarks", "labAttendanceAllocations", "longLeaveReplacements",
];

const colleges = process.argv[2] ? [db.collection("colleges").doc(process.argv[2])] : await db.collection("colleges").listDocuments();
let total = 0;
for (const college of colleges) {
  const sections = new Map((await college.collection("sections").get()).docs.map((d) => [d.id, d.data()]));
  for (const name of COLLECTIONS) {
    for (const d of (await college.collection(name).select("sectionId", "department", "year", "courseId").get()).docs) {
      const r = d.data();
      const s = r.sectionId ? sections.get(r.sectionId) : undefined;
      if (!s) continue;
      const why = ["department", "year", "courseId"].filter((f) => r[f] && s[f] && r[f] !== s[f]).map((f) => `${f} ${r[f]} (section: ${s[f]})`);
      if (!why.length) continue;
      total++;
      console.log(`${college.id}  ${name}/${d.id}  section ${s.name}  :: ${why.join("; ")}`);
    }
  }
}
console.log(`\n${total} record(s) to review.`);
