// READ-ONLY. Lists Employee IDs held by more than one record: the same ID twice in one college (faculty or
// supporting staff), or two faculty records in different colleges. Fix these before
// backfill-employee-id-keys.mjs, which leaves a shared ID unclaimed.
//   node scripts/audit-duplicate-employee-ids.mjs
import { init } from "./lib/scriptKit.mjs";
import { employeeIdGroups, describe } from "./lib/employeeIdGroups.mjs";

const { db } = init();
const { byCollege, facultyEverywhere } = await employeeIdGroups(db);
let total = 0;
for (const holders of byCollege.values()) {
  if (holders.length < 2) continue;
  total++;
  console.log(`Employee ID ${holders[0].employeeId} in one college: ${holders.map(describe).join(" | ")}`);
}
for (const holders of facultyEverywhere.values()) {
  if (new Set(holders.map((h) => h.collegeId)).size < 2) continue;
  total++;
  console.log(`Employee ID ${holders[0].employeeId} across colleges: ${holders.map(describe).join(" | ")}`);
}
console.log(`\n${total} shared Employee ID(s).`);
