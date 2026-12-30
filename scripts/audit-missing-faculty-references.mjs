// READ-ONLY. Lists references to faculty records that no longer exist (left by deletions made before Permanent
// Deletion): timetable periods, teaching assignments and class in-charge. Writes nothing.
//   node scripts/audit-missing-faculty-references.mjs
import { init } from "./lib/scriptKit.mjs";

const { db } = init();
let total = 0;
for (const college of await db.collection("colleges").listDocuments()) {
  const [faculty, users, slots, assignments, sections] = await Promise.all([
    college.collection("facultyMembers").select().get(),
    college.collection("users").select().get(),
    college.collection("timetableSlots").select("facultyId", "sectionName").get(),
    college.collection("teachingAssignments").select("facultyId", "sectionName", "isPast").get(),
    college.collection("sections").select("name", "department", "facultyInchargeUid").get(),
  ]);
  const ids = new Set(faculty.docs.map((d) => d.id));
  const logins = new Set(users.docs.map((d) => d.id));
  const report = (doc, what) => { total++; console.log(`${doc.ref.path}  :: ${what}`); };
  for (const d of slots.docs) if (d.get("facultyId") && !ids.has(d.get("facultyId"))) report(d, `period of missing faculty ${d.get("facultyId")}`);
  for (const d of assignments.docs) if (!d.get("isPast") && d.get("facultyId") && !ids.has(d.get("facultyId"))) report(d, `assignment of missing faculty ${d.get("facultyId")}`);
  for (const d of sections.docs) {
    const who = d.get("facultyInchargeUid"); // a login uid, or (older sections) a faculty record id
    if (who && !ids.has(who) && !logins.has(who)) report(d, `in-charge ${who} is neither a login nor a faculty record`);
  }
}
console.log(`\n${total} reference(s) to review.`);
