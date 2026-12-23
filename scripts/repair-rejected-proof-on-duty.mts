/**
 * Puts right attendance left On Duty by a REJECTED proof-after-event permission.
 *
 * Before the fix in studentPermissions/kind.ts, a rejected proof whose release of the attendance sessions failed was "retried"
 * by re-applying the duty: nothing changed, the request was marked done, and the students' periods stayed On Duty for good
 * (outside both held and attended). This finds those entries and gives them back - the mark held before the permission, or
 * Absent in a submitted session / unmarked in a draft - exactly what a rejection does.
 *
 *   npx tsx --env-file=.env scripts/repair-rejected-proof-on-duty.mts             -> DRY RUN (lists, writes nothing)
 *   npx tsx --env-file=.env scripts/repair-rejected-proof-on-duty.mts --apply     -> writes
 *   options: --college=<collegeId>   one college only
 *
 * Safe to repeat: it only touches an On Duty entry that no other permission still covers, so a second run finds nothing.
 * Before writing it saves backups/rejected-proof-on-duty-<time>.json with every session it is about to change (the entries
 * as they were), so a change can be put back.
 */
import { getAdminDb } from "../src/lib/firebase/admin";
import { coverOf, loadOnDutyDay, releaseOnDutyFromSessions } from "../src/lib/studentAttendance/onDuty";
import { sessionTargets } from "../src/lib/studentPermissions/kind";
import { PERMISSION_KIND, type PermissionPayload, type PermissionRequest } from "../src/lib/studentPermissions/types";
import { writeBackup } from "./lib/scriptKit.mjs";
import type { StudentAttendanceSession } from "../src/types";

const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--college="))?.slice(10);

const db = getAdminDb();
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");
console.log(`Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}\n`);

const colleges = only ? [only] : (await db.collection("colleges").select().get()).docs.map((d) => d.id);
interface Stuck { collegeId: string; requestId: string; sessionId: string; date: string; period: number | undefined; students: string[]; before: unknown }
const stuck: Stuck[] = [];
let rejected = 0, verified = 0;

for (const collegeId of colleges) {
  const snap = await db.collection("colleges").doc(collegeId).collection("approvalRequests")
    .where("kind", "==", PERMISSION_KIND).where("payload.afterProof.status", "==", "REJECTED").get();
  verified += (await db.collection("colleges").doc(collegeId).collection("approvalRequests")
    .where("kind", "==", PERMISSION_KIND).where("payload.afterProof.status", "==", "VERIFIED").count().get()).data().count;
  for (const doc of snap.docs) {
    const req = { id: doc.id, ...(doc.data() as Omit<PermissionRequest, "id">) } as PermissionRequest;
    rejected++;
    const payload: PermissionPayload = req.payload;
    const ids = new Set(payload.students.map((s) => s.id));
    const sections = new Map(sessionTargets(payload).map((t) => [`${t.section}|${t.year}`, t]));
    for (const date of payload.coverageDates) {
      const day = await loadOnDutyDay(db, collegeId, date);
      for (const t of sections.values()) {
        const sessions = await db.collection("colleges").doc(collegeId).collection("studentAttendance")
          .where("date", "==", date).where("sectionName", "==", t.section).where("year", "==", t.year).get();
        for (const s of sessions.docs) {
          const data = s.data() as StudentAttendanceSession;
          const hit = data.entries.filter((e) => ids.has(e.studentId) && e.status === "ON_DUTY" && coverOf(day?.byStudent[e.studentId], data.periodNumber) !== "ON_DUTY");
          if (hit.length > 0) stuck.push({ collegeId, requestId: req.id, sessionId: s.id, date, period: data.periodNumber, students: hit.map((e) => e.name ?? e.studentId), before: { entries: data.entries, presentCount: data.presentCount } });
        }
      }
    }
  }
}

console.log(`Rejected proof-after-event requests checked: ${rejected}  (verified ones, for information: ${verified})`);
console.log(`Sessions still holding On Duty for a rejected proof: ${stuck.length}`);
for (const s of stuck.slice(0, 50)) console.log(`  ${s.collegeId}  request ${s.requestId}  ${s.date} period ${s.period ?? "-"}  ${s.students.join(", ")}`);
if (stuck.length > 50) console.log(`  ... and ${stuck.length - 50} more`);

if (stuck.length > 0 && apply) {
  const file = writeBackup("rejected-proof-on-duty", stuck.map((s) => ({ collegeId: s.collegeId, sessionId: s.sessionId, ...(s.before as object) })));
  console.log(`\nBackup written: ${file}`);
  const byRequest = new Map<string, Stuck[]>();
  for (const s of stuck) byRequest.set(`${s.collegeId}|${s.requestId}`, [...(byRequest.get(`${s.collegeId}|${s.requestId}`) ?? []), s]);
  let changed = 0;
  for (const key of byRequest.keys()) {
    const [collegeId, requestId] = key.split("|");
    const doc = await db.collection("colleges").doc(collegeId).collection("approvalRequests").doc(requestId).get();
    const payload = (doc.data() as PermissionRequest).payload;
    changed += await releaseOnDutyFromSessions(db, collegeId, { dates: payload.coverageDates, students: sessionTargets(payload) });
  }
  console.log(`Entries given back: ${changed}`);
} else if (stuck.length > 0) {
  console.log("\nNothing written. Run again with --apply to put these entries right.");
}
