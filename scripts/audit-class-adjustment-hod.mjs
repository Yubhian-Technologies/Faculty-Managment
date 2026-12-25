/**
 * READ-ONLY. Never writes to Firestore.
 * For recent class adjustments, checks that the colleague asked (and the requester) can find the adjustment on their own
 * page: the page looks adjustments up by the faculty record the login resolves to (first facultyMembers doc with their
 * userUid), while an adjustment stores the faculty record id of the timetable assignment. Different ids = they see nothing.
 * Lists only the mismatches, and says whether the person holds an HOD role.
 *
 *   node scripts/audit-class-adjustment-hod.mjs --college=<id> [--days=14]
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const collegeId = opt("college");
if (!collegeId) { console.error("Pass --college=<id>"); process.exit(1); }
const days = Number(opt("days") ?? 14);
const { db } = init();
console.log("READ-ONLY class adjustment audit (nothing is written)\n");

const college = db.collection("colleges").doc(collegeId);
const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const snap = await college.collection("classAdjustments").where("date", ">=", from).get();
console.log(`${snap.size} adjustments since ${from}`);

const cache = new Map();
async function check(facultyId) {
  if (cache.has(facultyId)) return cache.get(facultyId);
  const fm = await college.collection("facultyMembers").doc(facultyId).get();
  const uid = fm.data()?.userUid;
  let res;
  if (!fm.exists) res = { problem: "faculty record missing" };
  else if (!uid) res = { problem: "record has no linked login" };
  else {
    const [all, user] = await Promise.all([
      college.collection("facultyMembers").where("userUid", "==", uid).get(),
      college.collection("users").doc(uid).get(),
    ]);
    const u = user.data() ?? {};
    const resolved = all.docs[0]?.id ?? uid;
    res = { uid, records: all.size, resolved, roles: [u.role, ...(u.roles ?? [])].filter(Boolean).join("+"), problem: resolved === facultyId ? "" : "id mismatch" };
  }
  cache.set(facultyId, res);
  return res;
}

let bad = 0;
for (const d of snap.docs) {
  const a = d.data();
  for (const [who, id, name] of [["colleague", a.counterpartFacultyId, a.counterpartName], ["requester", a.requesterFacultyId, a.requesterName]]) {
    const r = await check(id);
    if (!r.problem) continue;
    bad++;
    console.log(`${d.id} ${a.date} ${a.status} ${who} ${name} (${r.roles ?? "?"}): ${r.problem}; stored ${id}, page resolves ${r.resolved ?? "-"}, records for the login: ${r.records ?? "-"}`);
  }
}
console.log(`\n${bad} mismatches`);
