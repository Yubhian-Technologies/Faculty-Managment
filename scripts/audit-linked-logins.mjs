// READ-ONLY. Lists faculty / supporting staff records whose `userUid` points at a login that is not plainly theirs:
// another role (Principal, HOD ...), another college, a missing account, or a login two records share. Tells whether
// the old editable `userUid` was ever misused. Writes nothing.
//   node scripts/audit-linked-logins.mjs [collegeId]        (FIREBASE_ADMIN_* from .env)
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
const PLAIN = ["PANEL_MEMBER", "COLLEGE_STAFF"];

const colleges = process.argv[2] ? [db.collection("colleges").doc(process.argv[2])] : await db.collection("colleges").listDocuments();
let total = 0;
for (const college of colleges) {
  const [users, faculty, staff, system] = await Promise.all([
    college.collection("users").select("role").get(),
    college.collection("facultyMembers").select("userUid", "legalName", "employeeId").get(),
    college.collection("supportingStaff").select("userUid", "legalName", "employeeId").get(),
    db.collection("systemUsers").where("collegeId", "==", college.id).select("role").get(),
  ]);
  const roleOf = new Map(users.docs.map((d) => [d.id, d.data().role]));
  const inThisCollege = new Set(system.docs.map((d) => d.id));
  const records = [...faculty.docs, ...staff.docs].filter((d) => d.data().userUid);
  const uses = new Map();
  for (const d of records) uses.set(d.data().userUid, (uses.get(d.data().userUid) ?? 0) + 1);

  for (const d of records) {
    const uid = d.data().userUid;
    const why = [];
    if (!roleOf.has(uid)) why.push("no login in this college");
    else if (!PLAIN.includes(roleOf.get(uid))) why.push(`login role is ${roleOf.get(uid)}`);
    if (!inThisCollege.has(uid)) why.push("no role mapping in this college");
    if (uses.get(uid) > 1) why.push(`shared by ${uses.get(uid)} records`);
    if (!why.length) continue;
    total++;
    console.log(`${college.id}  ${d.ref.parent.id}/${d.id}  ${d.data().employeeId ?? "-"}  ${d.data().legalName ?? ""}  uid=${uid}  :: ${why.join("; ")}`);
  }
}
console.log(`\n${total} record(s) to review. A leadership account that also has a faculty record is normal; an unexpected one is not.`);
