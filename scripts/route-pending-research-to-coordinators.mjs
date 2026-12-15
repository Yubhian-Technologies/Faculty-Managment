// Puts research records that are waiting with R&D (status PENDING) but were never seen by their department's
// R&D Coordinator into that coordinator's "To review" list, so they are reviewed there first and then forwarded to
// R&D, as every new record already is (src/lib/research/coordinatorReview.ts). These are records saved before the
// department had a coordinator, or before the two-step review existed.
//
//   node scripts/route-pending-research-to-coordinators.mjs                       dry run: counts per department
//   node scripts/route-pending-research-to-coordinators.mjs --apply               moves them
//   node scripts/route-pending-research-to-coordinators.mjs --apply --college=<id>   one college only
//   node scripts/route-pending-research-to-coordinators.mjs --include-added-by-rnd   also records R&D entered for a staff member
//
// Moves only records that are PENDING, never reviewed by a coordinator and never decided. Sets status
// COORDINATOR_REVIEW + reviewDepartment + coordinatorUid. Leaves alone: a record whose department has no
// coordinator (it stays with R&D), a record whose owner IS the coordinator, and (unless the flag is given) a
// record someone else entered for the owner. Backup = the list of changed records with their old values (backups/).
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply } = parseArgs();
banner(apply);
const only = process.argv.find((a) => a.startsWith("--college="))?.split("=")[1];
const includeAdded = process.argv.includes("--include-added-by-rnd");

const MODULES = {
  publications: "publications", "research-profiles": "researchProfileRequests", "citation-metrics": "citationMetricsRequests",
  "consultancy-projects": "consultancyProjects", "seed-funding": "seedFundingProjects", "sponsored-projects": "sponsoredProjects",
  "discovery-innovation": "discoveryInnovations", "phd-supervision": "phdSupervisions", "research-services": "researchServices",
  hackathons: "hackathons", innovations: "innovations",
};
const same = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

const colleges = only ? [await db.collection("colleges").doc(only).get()] : (await db.collection("colleges").get()).docs;
const changes = [];
const summary = {};

for (const college of colleges) {
  if (!college.exists) continue;
  const c = college.ref;
  const seats = (await c.collection("roleSeats").where("role", "==", "RND_COORDINATOR").get()).docs
    .map((d) => ({ id: d.id, ...d.data() })).filter((s) => s.isActive !== false && s.holderUid);
  if (seats.length === 0) continue;
  const depts = (await c.collection("departments").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const chainOf = (name) => {
    let cur = depts.find((d) => same(d.name, name));
    if (!cur) return [{ name }];
    const out = []; const seen = new Set();
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.push({ id: cur.id, name: cur.name }); cur = cur.parentDepartmentId ? depts.find((d) => d.id === cur.parentDepartmentId) : undefined; }
    return out;
  };
  const coordinatorFor = (department) => {
    for (const level of chainOf(department)) {
      const seat = seats.find((s) => (level.id && s.departmentId ? s.departmentId === level.id : same(s.departmentName, level.name)));
      if (seat) return { uid: seat.holderUid, department: seat.departmentName ?? level.name };
    }
    return null;
  };
  const deptOfOwner = new Map();
  const ownerDepartment = async (uid) => {
    if (deptOfOwner.has(uid)) return deptOfOwner.get(uid);
    const f = (await c.collection("facultyMembers").where("userUid", "==", uid).limit(1).get()).docs[0]?.get("department");
    const d = f || (await c.collection("users").doc(uid).get()).get("department") || "";
    deptOfOwner.set(uid, d);
    return d;
  };

  for (const [module, collection] of Object.entries(MODULES)) {
    const snap = await c.collection(collection).where("status", "==", "PENDING").get();
    for (const d of snap.docs) {
      const r = d.data();
      if (r.coordinatorReviewedAt || r.reviewedAt) continue;
      const ownerUid = r.uid || d.id;
      if (!includeAdded && r.addedBy && r.addedBy !== ownerUid) continue;
      const dept = r.reviewDepartment || (await ownerDepartment(ownerUid));
      if (!dept) continue;
      const coord = coordinatorFor(dept);
      if (!coord || coord.uid === ownerUid) continue;
      const key = `${college.id} / ${coord.department} / ${module}`;
      summary[key] = (summary[key] ?? 0) + 1;
      changes.push({ college: college.id, collection, id: d.id, before: { status: r.status, reviewDepartment: r.reviewDepartment ?? null, coordinatorUid: r.coordinatorUid ?? null }, after: { status: "COORDINATOR_REVIEW", reviewDepartment: coord.department, coordinatorUid: coord.uid } });
    }
  }
}

for (const [k, n] of Object.entries(summary).sort()) console.log(`  ${k}: ${n}`);
console.log(`Records to move to a coordinator's To review: ${changes.length}`);
if (!apply || changes.length === 0) { console.log(apply ? "Nothing to move." : "Dry run - nothing written."); process.exit(0); }

const file = writeBackup("research-moved-to-coordinators", changes);
let done = 0;
for (let i = 0; i < changes.length; i += 400) {
  const batch = db.batch();
  for (const ch of changes.slice(i, i + 400)) {
    batch.update(db.collection("colleges").doc(ch.college).collection(ch.collection).doc(ch.id), { ...ch.after, updatedAt: new Date() });
  }
  await batch.commit();
  done += Math.min(400, changes.length - i);
}
console.log(`Moved ${done} records. Backup with the old values: ${file}`);
