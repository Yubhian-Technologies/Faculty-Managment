// Puts a NEW main department over existing top-level departments (VWU: BASIC SCIENCE (BS) over BSE / BSP / BSC / BSM).
//
//   node scripts/attach-basic-science-subdepartments.mjs --college=<id>                  dry run (default): prints the plan, writes nothing
//   node scripts/attach-basic-science-subdepartments.mjs --college=<id> --apply          writes (after saving a backup in backups/)
//   node scripts/attach-basic-science-subdepartments.mjs --college=<id> --rollback=<backup file>   undoes an --apply
//
// Writes (and nothing else): the new parent department + its name / code lock docs + its EMPTY HOD seat; `parentDepartmentId`
// on each child; removes a stale `hasSubDepartments: false` key from the children that carry one; one audit entry.
// Never touches a child's name / code / id / years / managed branches, any HOD seat or holder (the retired
// "BASIC SCIENCE ENGLISH" seat included), faculty, sections, students, courses, attendance, leave or timetables.
import { FieldValue } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";
import { planAttach } from "./lib/attachSubDepartments.mjs";

const { db } = init();
const { apply, opt } = parseArgs();
const collegeId = opt("college");
const rollbackFile = opt("rollback");
if (!collegeId) { console.error("Give --college=<college id>."); process.exit(1); }
banner(apply);
const college = db.collection("colleges").doc(collegeId);
const SPEC = { parentName: "BASIC SCIENCE", parentCode: "BS", childCodes: ["BSE", "BSP", "BSC", "BSM"] };

if (rollbackFile) {
  const b = JSON.parse(readFileSync(rollbackFile, "utf8"));
  console.log(`Rollback of ${b.parentId} (${b.at}).`);
  if (!apply) { console.log("Dry run - add --apply to roll back."); process.exit(0); }
  const batch = db.batch();
  batch.delete(college.collection("departments").doc(b.parentId));
  for (const id of b.lockIds) batch.delete(college.collection("departmentKeys").doc(id));
  if (b.seatId) batch.delete(college.collection("roleSeats").doc(b.seatId));
  for (const c of b.children) {
    batch.update(college.collection("departments").doc(c.id), { parentDepartmentId: FieldValue.delete(), ...(c.hadHasSub === false ? { hasSubDepartments: false } : {}) });
  }
  await batch.commit();
  console.log("Rolled back: parent, locks and empty seat removed; children restored.");
  process.exit(0);
}

const countAll = async () => Object.fromEntries(await Promise.all(["facultyMembers", "sections", "attendanceRecords", "leaveRequests", "students", "timetableSlots", "teachingAssignments"].map(async (c) => [c, (await college.collection(c).count().get()).data().count])));
// The four departments' own records (what the plan must leave exactly as it is).
const ownCounts = async (names, ids) => ({
  faculty: (await college.collection("facultyMembers").where("department", "in", names).count().get()).data().count,
  sections: (await college.collection("sections").where("departmentId", "in", ids).count().get()).data().count,
  attendanceRecords: (await college.collection("attendanceRecords").where("department", "in", names).count().get()).data().count,
  leaveRequests: (await college.collection("leaveRequests").where("department", "in", names).count().get()).data().count,
});
const countsBefore = { ...(await countAll()) };
const departments = (await college.collection("departments").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const childDocs = SPEC.childCodes.map((c) => departments.find((d) => d.code === c)).filter(Boolean);
const bsNames = childDocs.map((d) => d.name), bsIds = childDocs.map((d) => d.id);
const bsBefore = bsNames.length ? await ownCounts(bsNames, bsIds) : {};
console.log("College counts before:", JSON.stringify(countsBefore));
console.log("The four departments own records before:", JSON.stringify(bsBefore));
const keys = (await college.collection("departmentKeys").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const plan = planAttach(departments, keys, SPEC);

console.log("New parent:", JSON.stringify(plan.parentDoc));
for (const c of plan.children) console.log(`  child ${c.code} ${c.name} (${c.id}): parentDepartmentId <- new parent`);
for (const f of plan.staleFlags) console.log(`  clear stale ${f.field}=${f.value} on ${f.name}`);
console.log("  lock docs:", plan.locks.map((l) => l.id).join(", "));
console.log("  empty HOD seat for the new department (no holder). Existing seats are NOT touched.");
if (plan.errors.length) { console.log("\nCANNOT APPLY:\n - " + plan.errors.join("\n - ")); process.exit(plan.errors.length ? 2 : 0); }
if (!apply) { console.log("\nDry run - nothing written. Add --apply to write."); process.exit(0); }

const parentRef = college.collection("departments").doc();
const now = new Date();
const seatRef = college.collection("roleSeats").doc();
const backupFile = writeBackup("attach-basic-science", {
  at: now.toISOString(), collegeId, parentId: parentRef.id, seatId: seatRef.id, lockIds: plan.locks.map((l) => l.id),
  children: plan.children.map((c) => ({ id: c.id, hadHasSub: departments.find((d) => d.id === c.id)?.hasSubDepartments })),
  before: Object.fromEntries(plan.children.map((c) => [c.id, departments.find((d) => d.id === c.id)])),
});
await db.runTransaction(async (tx) => {
  const kids = await Promise.all(plan.children.map((c) => tx.get(college.collection("departments").doc(c.id))));
  for (const k of kids) if (!k.exists || k.get("parentDepartmentId")) throw new Error(`Changed meanwhile: ${k.id}`);
  const lockSnaps = await Promise.all(plan.locks.map((l) => tx.get(college.collection("departmentKeys").doc(l.id))));
  if (lockSnaps.some((s) => s.exists)) throw new Error("A name / code lock appeared meanwhile.");
  tx.set(parentRef, { collegeId, ...plan.parentDoc, createdAt: now, updatedAt: now });
  for (const l of plan.locks) tx.set(college.collection("departmentKeys").doc(l.id), { departmentId: parentRef.id, field: l.data.field, updatedAt: now });
  tx.set(seatRef, { collegeId, role: "HOD", label: `Head of Department - ${plan.parentDoc.name}`, departmentId: parentRef.id, departmentName: plan.parentDoc.name, holderUid: null, holderName: "", isActive: true, createdAt: now, updatedAt: now });
  for (const c of plan.children) {
    const flagged = plan.staleFlags.some((f) => f.id === c.id);
    tx.update(college.collection("departments").doc(c.id), { parentDepartmentId: parentRef.id, ...(flagged ? { hasSubDepartments: FieldValue.delete() } : {}) });
  }
  tx.set(college.collection("auditLogs").doc(), { collegeId, action: "DEPARTMENTS_ATTACHED_TO_PARENT", performedBy: "script", performedByName: "attach-basic-science-subdepartments", targetId: parentRef.id, details: { parent: plan.parentDoc.name, children: plan.children.map((c) => c.name) }, timestamp: now });
});
const countsAfter = await countAll();
const bsAfter = await ownCounts(bsNames, bsIds);
console.log("\nCollege counts after: ", JSON.stringify(countsAfter), JSON.stringify(countsAfter) === JSON.stringify(countsBefore) ? "- unchanged" : "- DIFFERENT, STOP");
console.log("The four departments own records after: ", JSON.stringify(bsAfter), JSON.stringify(bsAfter) === JSON.stringify(bsBefore) ? "- unchanged" : "- DIFFERENT, STOP");
console.log(`\nApplied. Parent ${parentRef.id}. Backup: ${backupFile}\nRoll back with: node scripts/attach-basic-science-subdepartments.mjs --college=${collegeId} --rollback="${backupFile}" --apply`);
