// Lists Functional Unit memberships of people who have left (faculty Resigned / Retired, students Discontinued /
// Graduated, records gone). READ-ONLY unless --apply is given; review the list before applying.
//   node scripts/audit-unit-memberships.mjs [collegeId] [--apply]        (FIREBASE_ADMIN_* from .env)
import { readFileSync } from "node:fs";
import { cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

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

const apply = process.argv.includes("--apply");
const only = process.argv.slice(2).find((a) => !a.startsWith("--"));
const colleges = only ? [db.collection("colleges").doc(only)] : await db.collection("colleges").listDocuments();
const by = { uid: "script", name: "audit-unit-memberships" };
let total = 0;

async function leftBecause(college, key) {
  if (key.startsWith("S_")) {
    const s = await college.collection("students").doc(key.slice(2)).get();
    if (!s.exists) return "record gone";
    return ["DISCONTINUED", "GRADUATED"].includes(s.get("status")) ? s.get("status") : null;
  }
  const f = await college.collection("facultyMembers").where("userUid", "==", key).limit(1).get();
  if (f.empty) return "record gone";
  const status = f.docs[0].get("status");
  return ["RESIGNED", "RETIRED"].includes(status) ? status : null;
}

async function end(college, key, m) {
  const location = db.collection("locations").doc(m.locationId);
  const now = new Date();
  for (const unitId of new Set([m.active?.unitId, m.pending?.unitId].filter(Boolean))) {
    const ref = location.collection("functionalUnits").doc(unitId);
    const unit = await ref.get();
    if (!unit.exists) continue;
    const patch = {};
    if (unit.get("head")?.uid === key && unit.get("head")?.collegeId === college.id) patch.head = null;
    if (m.pending && unit.get("pendingHead")?.requestId === m.pending.requestId) patch.pendingHead = null;
    if (Object.keys(patch).length) await ref.update({ ...patch, updatedAt: now, version: (unit.get("version") ?? 0) + 1 });
  }
  if (m.active?.memberId) {
    const ref = location.collection("functionalUnitMembers").doc(m.active.memberId);
    if ((await ref.get()).exists) await ref.update({ active: false, removedAt: now, removedBy: by });
  }
  if (m.pending) {
    const ref = college.collection("unitMemberRequests").doc(m.pending.requestId);
    const r = await ref.get();
    if (r.exists && ["PENDING_HOD", "PENDING_PRINCIPAL"].includes(r.get("status"))) {
      await ref.update({ status: "CANCELLED", updatedAt: now, version: (r.get("version") ?? 0) + 1 });
    }
  }
  // Waiting leave / permissions go back to the HOD.
  if (!key.startsWith("S_")) {
    for (const [name, open] of [["leaveRequests", ["PENDING_HOD", "PENDING_PRINCIPAL"]], ["permissionRequests", ["PENDING_HOD"]]]) {
      for (const d of (await college.collection(name).where("uid", "==", key).get()).docs) {
        if (d.get("unitRoute") && open.includes(d.get("status"))) await d.ref.update({ unitRoute: FieldValue.delete(), updatedAt: now });
      }
    }
  }
  await college.collection("functionalUnitOf").doc(key).delete();
}

for (const college of colleges) {
  for (const d of (await college.collection("functionalUnitOf").get()).docs) {
    const why = await leftBecause(college, d.id);
    if (!why) continue;
    total++;
    const m = d.data();
    console.log(`${college.id}  ${d.id}  ${m.active?.unitName ?? m.pending?.unitName ?? ""}  :: ${why}`);
    if (apply) await end(college, d.id, m);
  }
}
console.log(`\n${total} membership(s) ${apply ? "ended" : "to review (nothing was changed)"}.`);
