/**
 * Brings student-permission data up to date for a department that was ALREADY renamed (before the rename cascade covered
 * permissions): requests (scope, inbox key, year owner, students' department) and the college's per-department settings.
 *
 *   npx tsx --env-file=.env scripts/repair-renamed-department-permissions.mts --college=<id>                    -> DRY RUN: lists
 *       permission `scope` values that match no current department name (the candidates for --from)
 *   npx tsx --env-file=.env scripts/repair-renamed-department-permissions.mts --college=<id> --from=OLD --to=NEW  -> DRY RUN: counts
 *   ... add --apply to write. Safe to repeat (a second run finds nothing). Saves backups/renamed-department-permissions-<time>.json first.
 */
import { getAdminDb } from "../src/lib/firebase/admin";
import { renameDepartmentInPermissions, renamedRequestPatch } from "../src/lib/studentPermissions/renameDepartment";
import { PERMISSION_KIND } from "../src/lib/studentPermissions/types";
import { writeBackup } from "./lib/scriptKit.mjs";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const apply = process.argv.includes("--apply");
const collegeId = arg("college");
const from = arg("from");
const to = arg("to");
if (!collegeId) { console.error("Give --college=<collegeId>."); process.exit(1); }

const db = getAdminDb();
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");
console.log(`Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}\n`);
const college = db.collection("colleges").doc(collegeId);

if (!from || !to) {
  const names = new Set((await college.collection("departments").get()).docs.map((d) => (d.data() as { name?: string }).name ?? ""));
  const snap = await college.collection("approvalRequests").where("kind", "==", PERMISSION_KIND).select("scope").get();
  const stray = new Map<string, number>();
  for (const d of snap.docs) {
    const scope = (d.data() as { scope?: string }).scope;
    if (scope && !names.has(scope)) stray.set(scope, (stray.get(scope) ?? 0) + 1);
  }
  console.log("Current departments:", [...names].join(", "));
  console.log(stray.size ? "Scopes matching no department (use as --from):" : "Every request scope matches a department.");
  for (const [s, n] of stray) console.log(`  ${s}: ${n} request(s)`);
  process.exit(0);
}

const docs = new Map<string, { id: string; data: Record<string, unknown> }>();
for (const f of ["scope", "payload.ownerDepartment"]) {
  const snap = await college.collection("approvalRequests").where("kind", "==", PERMISSION_KIND).where(f, "==", from).get();
  for (const d of snap.docs) docs.set(d.id, { id: d.id, data: d.data() });
}
const affected = [...docs.values()].filter((d) => renamedRequestPatch(d.data, from, to));
const cfg = (await college.collection("settings").doc("studentPermissionConfig").get()).data() as { departments?: Record<string, unknown> } | undefined;
console.log(`Requests to change: ${affected.length}; settings row "${from}": ${cfg?.departments && from in cfg.departments ? (to in cfg.departments ? "present, but \"" + to + "\" already has one (left)" : "will move") : "none"}`);
if (apply && (affected.length || cfg?.departments)) {
  writeBackup("renamed-department-permissions", [...affected.map((r) => ({ collegeId, kind: "request", ...r })), { collegeId, kind: "config", from, to, config: cfg ?? null }]);
  console.log("Written:", await renameDepartmentInPermissions(db, collegeId, from, to));
}
