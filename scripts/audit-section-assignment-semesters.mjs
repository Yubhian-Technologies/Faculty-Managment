/**
 * READ-ONLY. For one college + department + year, lists every section's teaching assignments grouped by
 * `timetableSemester` (and isPast), plus the course-year's configured semesters, so we can see why the
 * Timetable "Add a subject" picker shows another semester's subjects. Writes nothing.
 *
 * Usage: node scripts/audit-section-assignment-semesters.mjs --college=<id|name part> --dept="Mechanical" --year=3
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const { db } = init();
console.log("READ-ONLY (nothing is written)\n");

const collegeArg = (opt("college") ?? "").toLowerCase();
const deptArg = (opt("dept") ?? "").toLowerCase();
const year = Number(opt("year") ?? 3);

const colleges = (await db.collection("colleges").get()).docs.filter((d) => !collegeArg || d.id.toLowerCase() === collegeArg || String(d.get("name") ?? "").toLowerCase().includes(collegeArg));
for (const c of colleges) {
  console.log(`College: ${c.get("name")} (${c.id})`);
  const secs = (await c.ref.collection("sections").where("year", "==", year).get()).docs
    .filter((s) => !deptArg || String(s.get("department") ?? "").toLowerCase().includes(deptArg));
  if (!secs.length) { console.log("  no matching sections\n"); continue; }
  const courseIds = [...new Set(secs.map((s) => s.get("courseId")))];
  for (const cid of courseIds) {
    const t = (await c.ref.collection("courseYearTimings").where("courseId", "==", cid).where("year", "==", year).get()).docs[0];
    const sems = (t?.get("semesters") ?? []).map((x) => `S${x.semester} ${x.start ?? x.semesterStart ?? ""}..${x.end ?? x.semesterEnd ?? ""} classWork ${x.classWorkStart ?? ""}..${x.classWorkEnd ?? ""}`);
    console.log(`  course ${cid} year ${year} semesters:\n    ${sems.join("\n    ") || "(none configured)"}`);
  }
  for (const s of secs) {
    console.log(`\n  Section ${s.get("name")} [${s.id}] dept=${s.get("department")} course=${s.get("courseName") ?? s.get("courseId")}`);
    const tas = (await c.ref.collection("teachingAssignments").where("sectionId", "==", s.id).get()).docs;
    const groups = new Map();
    for (const a of tas) {
      const d = a.data();
      const key = `${d.isPast ? "PAST " : ""}timetableSemester=${d.timetableSemester ?? "UNTAGGED"}`;
      (groups.get(key) ?? groups.set(key, []).get(key)).push(`${d.subjectCode ?? ""} ${d.subjectName ?? ""} - ${d.facultyName ?? ""}`);
    }
    console.log(`  ${tas.length} assignment(s) on this section:`);
    for (const [k, list] of [...groups].sort()) { console.log(`   ${k}  (${list.length})`); for (const l of list) console.log(`      ${l}`); }
    const slots = (await c.ref.collection("timetableSlots").where("sectionId", "==", s.id).get()).docs;
    const slotSems = {};
    for (const x of slots) { const k = x.get("semester") ?? "UNTAGGED"; slotSems[k] = (slotSems[k] ?? 0) + 1; }
    console.log(`  timetable slots by semester: ${JSON.stringify(slotSems)}`);
  }
  console.log();
}
