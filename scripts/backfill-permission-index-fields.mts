/**
 * Adds the indexable fields (studentIds, ownerDepartment, years, sectionKeys, mentorUids) to student permission requests
 * raised before they existed. The Permissions lists read ONLY those fields in the query, so run this once per environment
 * BEFORE (or right after) deploying the new lists - until it has run, an old request is not found by a department,
 * mentor or class view.
 *
 *   npx tsx --env-file=.env scripts/backfill-permission-index-fields.mts             -> DRY RUN (counts, nothing written)
 *   npx tsx --env-file=.env scripts/backfill-permission-index-fields.mts --apply     -> writes
 *   options: --college=<collegeId>   one college only
 *
 * Safe to repeat: a request that already has the fields is left alone, and only those five payload fields are written
 * (merge), so nothing else on a request - or its history - is touched. Writes backups/permission-index-fields-<time>.json
 * with the previous values of what it changed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { getAdminDb } from "../src/lib/firebase/admin";
import { loadYearRules, yearOwnerOf } from "../src/lib/studentPermissions/directory";
import { buildIndexFields, hasIndexFields } from "../src/lib/studentPermissions/indexFields";
import { PERMISSION_KIND, type PermissionPayload } from "../src/lib/studentPermissions/types";

const apply = process.argv.includes("--apply");
const only = process.argv.find((a) => a.startsWith("--college="))?.slice(10);

const db = getAdminDb();
const colleges = only ? [only] : (await db.collection("colleges").select().get()).docs.map((d) => d.id);
const backup: { path: string; added: string[] }[] = [];
let seen = 0, todo = 0, written = 0, skipped = 0;

for (const collegeId of colleges) {
  const col = db.collection("colleges").doc(collegeId).collection("approvalRequests");
  const rules = await loadYearRules(db, collegeId);
  const snap = await col.where("kind", "==", PERMISSION_KIND).get();
  for (const doc of snap.docs) {
    seen++;
    const payload = (doc.data() as { payload: PermissionPayload; scope: string }).payload;
    if (hasIndexFields(payload)) continue;
    todo++;
    const first = payload.students?.[0];
    if (!first) { skipped++; console.log(`  SKIP ${collegeId}/${doc.id}: no students on the request`); continue; }
    // Mentors are not on old requests: read them from the students' records as they are now.
    const records = await db.getAll(...payload.students.map((s) => db.collection("colleges").doc(collegeId).collection("students").doc(s.id)));
    const mentorOf = new Map(records.filter((r) => r.exists).map((r) => [r.id, (r.data() as { mentorUid?: string }).mentorUid] as const));
    const students = payload.students.map((s) => ({ ...s, ...(mentorOf.get(s.id) ? { mentorUid: mentorOf.get(s.id) } : {}) }));
    const fields = buildIndexFields(students, yearOwnerOf(rules, (doc.data() as { scope: string }).scope, first));
    console.log(`  ${apply ? "SET " : "WOULD SET "}${collegeId}/${doc.id}: owner=${fields.ownerDepartment} years=${fields.years?.join(",")} students=${fields.studentIds?.length}`);
    if (!apply) continue;
    backup.push({ path: doc.ref.path, added: Object.keys(fields) });
    await doc.ref.set({ payload: { ...fields, students } }, { merge: true });
    written++;
  }
}

console.log(`\n${seen} permission requests read, ${todo} needed the fields, ${apply ? `${written} written` : "none written (dry run)"}, ${skipped} skipped.`);
if (apply && backup.length) {
  mkdirSync("backups", { recursive: true });
  const file = `backups/permission-index-fields-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify(backup, null, 2));
  console.log(`Backup: ${file}`);
}
