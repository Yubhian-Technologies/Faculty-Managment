/**
 * READ-ONLY REPORT. Lists the semester assignments (subjectSemesterAssignments) a department holds, by year + semester,
 * and flags the ones that came to it another way than being assigned to it:
 *   - "narrowed": the row belongs to a feeder department but names this department in secondaryDepartmentNames;
 *   - rows filed under another department's Course doc.
 * Use it when HOD > Subject Allocation lists subjects that Academics does not show as assigned to the department.
 * Writes nothing.
 *
 * Usage: node scripts/audit-department-subject-assignments.mjs --college=<collegeId> --department="<department name>"
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const collegeId = opt("college");
const deptName = opt("department");
if (!collegeId || !deptName) { console.error('Usage: --college=<id> --department="<name>"'); process.exit(1); }
const { db } = init();
const college = db.collection("colleges").doc(collegeId);

const depts = (await college.collection("departments").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const dept = depts.find((d) => String(d.name ?? "").trim().toLowerCase() === deptName.trim().toLowerCase());
if (!dept) { console.error(`No department named "${deptName}". Known: ${depts.map((d) => d.name).join(", ")}`); process.exit(1); }
const courses = new Map((await college.collection("courses").get()).docs.map((d) => [d.id, d.data()]));

const rows = (await college.collection("subjectSemesterAssignments").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const mine = rows.filter((a) => a.departmentId === dept.id || (Array.isArray(a.secondaryDepartmentNames) && a.secondaryDepartmentNames.includes(dept.name)));
console.log(`READ-ONLY. ${dept.name} (${dept.id}): ${mine.length} semester assignments of ${rows.length} in the college.\n`);

const by = new Map();
for (const a of mine) {
  const k = `year ${a.year ?? "-"} / semester ${a.semester ?? "-"}`;
  if (!by.has(k)) by.set(k, []);
  by.get(k).push(a);
}
for (const [k, list] of [...by].sort()) {
  console.log(`${k}: ${list.length}`);
  for (const a of list.sort((x, y) => String(x.subjectCode).localeCompare(String(y.subjectCode)))) {
    const own = a.departmentId === dept.id;
    const course = courses.get(a.courseId);
    const made = a.createdAt?.toDate ? a.createdAt.toDate().toISOString().slice(0, 10) : "";
    console.log(`  ${String(a.subjectCode ?? "").padEnd(14)} ${String(a.subjectName ?? "").slice(0, 46).padEnd(46)} ${own ? "own row " : "narrowed"} course=${course?.name ?? a.courseId} created=${made} by=${a.assignedByName ?? a.createdBy ?? ""}`);
  }
}
