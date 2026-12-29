// READ-ONLY. Lists students whose status and placement disagree - what the old edit form could leave behind:
// Detained with no record of the year, Regular still carrying a discontinued / unplaced-detained stamp, Discontinued
// still in a section, and a year that differs from the section's. Writes nothing; fix each through the lifecycle
// actions on the student's profile.
//   node scripts/audit-student-status.mjs [collegeId]        (FIREBASE_ADMIN_* from .env)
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

const colleges = process.argv[2] ? [db.collection("colleges").doc(process.argv[2])] : await db.collection("colleges").listDocuments();
let total = 0;
for (const college of colleges) {
  const [students, sections] = await Promise.all([
    college.collection("students")
      .select("name", "rollNumber", "status", "department", "year", "section", "courseId", "detainedAt", "detainedFromYear", "detainedPlacedAt", "discontinuedAt")
      .get(),
    college.collection("sections").select("name", "department", "year", "courseId").get(),
  ]);
  const sectionKey = (s) => `${s.department}|${s.courseId ?? ""}|${s.section ?? s.name}`;
  const years = new Map();
  for (const d of sections.docs) {
    const key = sectionKey(d.data());
    years.set(key, (years.get(key) ?? new Set()).add(d.data().year));
  }

  for (const d of students.docs) {
    const s = d.data();
    const why = [];
    if (s.status === "DETAINED" && !s.detainedFromYear) why.push("Detained with no detainedFromYear");
    if ((s.status ?? "REGULAR") === "REGULAR" && s.discontinuedAt) why.push("Regular but has discontinuedAt");
    if ((s.status ?? "REGULAR") === "REGULAR" && s.detainedAt && !s.detainedPlacedAt) why.push("Regular but detained and never placed");
    if (s.status === "DISCONTINUED" && s.section) why.push(`Discontinued but still in Section ${s.section}`);
    const sectionYears = s.section ? years.get(sectionKey(s)) : undefined;
    if (sectionYears && !sectionYears.has(s.year)) why.push(`Year ${s.year}, but Section ${s.section} is Year ${[...sectionYears].join("/")}`);
    if (!why.length) continue;
    total++;
    console.log(`${college.id}  students/${d.id}  ${s.rollNumber ?? "-"}  ${s.name ?? ""}  :: ${why.join("; ")}`);
  }
}
console.log(`\n${total} student record(s) to review.`);
