/**
 * READ-ONLY. Never writes to Firestore.
 * Lists open cover (substitute / handover) requests on leave that has not ended, with the role of the person named, and
 * whether the named uid is a real login - to find a request the named person cannot see in their Work Adjustments inbox.
 *
 *   node scripts/audit-pending-cover-requests.mjs --college=<id>
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const collegeId = opt("college");
if (!collegeId) { console.error("Pass --college=<id>"); process.exit(1); }
const { db } = init();
console.log("READ-ONLY pending cover request audit (nothing is written)\n");
const college = db.collection("colleges").doc(collegeId);
const since = new Date(Date.now() - 86400000);
const snap = await college.collection("leaveRequests").where("status", "in", ["PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT", "APPROVED"]).where("toDate", ">=", since).get();
console.log(`${snap.size} live leave requests`);
const users = new Map();
for (const d of snap.docs) {
  const r = d.data();
  for (const a of r.adjustmentRequests ?? []) {
    if (a.status !== "PENDING") continue;
    if (!users.has(a.assigneeUid)) users.set(a.assigneeUid, (await college.collection("users").doc(a.assigneeUid).get()).data() ?? null);
    const u = users.get(a.assigneeUid);
    console.log(`${d.id} leave of ${r.employeeName} (${r.status}) -> ${a.kind} to ${a.assigneeName}: login ${u ? "found, role " + [u.role, ...(u.roles ?? [])].join("+") : "NOT FOUND for uid " + a.assigneeUid}; ${(a.periods ?? []).filter((p) => p.status === "PENDING").length} pending periods`);
  }
}
