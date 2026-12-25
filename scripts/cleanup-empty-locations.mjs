// Removes locations that have no college left (and their own location logins). DRY RUN BY DEFAULT.
//
//   node scripts/cleanup-empty-locations.mjs --backup=<full backup dir>
//   node scripts/cleanup-empty-locations.mjs --apply --backup=<dir> --confirm=<project id> --i-understand-this-deletes-production-data
//
// A location is planned only when it is on the explicit list below AND the live database agrees: no college refers to it,
// every systemUsers record that names it is one of its own locationUsers, and none of its logins is a login of a college,
// of a kept location, or a global role. The planned documents (the location, everything under it, the logins' systemUsers
// records) must be in the backup exactly as they are live, else it aborts. Auth accounts of its own logins are deleted
// too (orphan accounts of other things are never touched). Deepest documents first, every path logged.
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { createReadStream, readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";
import { encode } from "./lib/dumpCodec.mjs";

const { db, auth } = init();
const { apply, opt, flag } = parseArgs();
const PROJECT = process.env.FIREBASE_ADMIN_PROJECT_ID;
setInterval(() => {}, 1 << 30);
const die = (m) => { console.error(`\nABORT: ${m}`); process.exit(2); };
const LOCATIONS = [
  { id: "4nsvZoBbV67rl15XQ8ln", name: "VALLEY VISTA CAMPUS" }, { id: "scSAo72XFdBnGZdaIE0Y", name: "ORCHARD PARK CAMPUS" },
  { id: "wLBUNSHwj7WaW5uFqIoK", name: "LAKE VIEWS CAMPUS" }, { id: "yGY2o7ROO3llz6HYuewu", name: "dummy loc" },
];
const KEEP_LOCATIONS = new Set(["hVxnickEdH3Xe0Irz1Zo", "ORgE8EM0WUqnzmHwbb9w", "mXKJwNzbSQ7PmH0qkAbI"]); // GREEN MEADOWS, GREEN MEADOWS-TEST, shivv
const GLOBAL_ROLES = new Set(["SUPER_ADMIN", "MANAGEMENT", "FINANCE", "PURCHASE_DEPT", "CHAIRMAN"]);
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function walkDoc(ref, out) {
  for (const c of await ref.listCollections()) {
    const refs = await c.listDocuments(); const have = new Set((await c.select().get()).docs.map((d) => d.ref.path));
    for (const r of refs) out.push({ path: r.path, ghost: !have.has(r.path) });
    for (const r of refs) await walkDoc(r, out);
  }
}

console.log(`Project: ${PROJECT}  (${process.env.FIRESTORE_EMULATOR_HOST ? "EMULATOR" : "LIVE Firestore"})`);
const colleges = (await db.collection("colleges").get()).docs;
const collegeIds = new Set(colleges.map((d) => d.id));
const collegeLogins = new Set();
for (const c of colleges) for (const r of await c.ref.collection("users").listDocuments()) collegeLogins.add(r.id);
const keptLocationLogins = new Set();
for (const id of KEEP_LOCATIONS) for (const r of await db.collection("locations").doc(id).collection("locationUsers").listDocuments()) keptLocationLogins.add(r.id);
const superAdmins = new Set((await db.collection("superAdmins").get()).docs.map((d) => d.id));

const problems = []; const plan = {}; const paths = []; const authUids = [];
for (const l of LOCATIONS) {
  const ref = db.collection("locations").doc(l.id); const d = await ref.get();
  if (!d.exists) { problems.push(`${l.name}: already gone`); continue; }
  if (KEEP_LOCATIONS.has(l.id)) die(`${l.id} is a kept location.`);
  if ((d.get("name") ?? "").trim().toLowerCase() !== l.name.toLowerCase()) die(`${l.id} is now named "${d.get("name")}", expected "${l.name}".`);
  const withCollege = colleges.filter((c) => c.get("locationId") === l.id);
  if (withCollege.length) { problems.push(`${l.name}: still used by ${withCollege.map((c) => c.get("name")).join(", ")} - skipped`); continue; }
  const out = []; await walkDoc(ref, out);
  const own = (await ref.collection("locationUsers").listDocuments()).map((r) => r.id);
  let ok = true; const sysPaths = [];
  for (const s of (await db.collection("systemUsers").where("locationId", "==", l.id).get()).docs) if (!own.includes(s.id)) { problems.push(`${l.name}: systemUsers/${s.id} (${s.get("role")}) uses it but is not its own login - skipped`); ok = false; }
  for (const uid of own) {
    const why = collegeLogins.has(uid) ? "login of a college" : keptLocationLogins.has(uid) ? "login of a kept location" : superAdmins.has(uid) ? "super admin" : null;
    const s = await db.collection("systemUsers").doc(uid).get();
    if (why || (s.exists && (GLOBAL_ROLES.has(s.get("role")) || (s.get("collegeId") && collegeIds.has(s.get("collegeId")))))) { problems.push(`${l.name}: login ${uid} is ${why ?? "a global / college role"} - skipped`); ok = false; }
    if (s.exists) sysPaths.push(`systemUsers/${uid}`);
  }
  if (!ok) continue;
  const mine = [...out.map((x) => x.path), `locations/${l.id}`, ...sysPaths];
  plan[l.id] = { name: l.name, documents: out.filter((x) => !x.ghost).length, parentOnly: out.filter((x) => x.ghost).length, logins: own, paths: mine };
  paths.push(...mine); authUids.push(...own);
}
const allPaths = [...new Set(paths)];
for (const p of allPaths) if (!(/^locations\/([^/]+)(\/|$)/.test(p) && LOCATIONS.some((l) => p.startsWith(`locations/${l.id}`))) && !/^systemUsers\/[^/]+$/.test(p)) die(`planned path ${p} is outside the allowed shapes.`);
const authList = [...new Set(authUids)];
const authSha = createHash("sha256").update([...authList].sort().join("\n")).digest("hex");
const pathsSha = createHash("sha256").update([...allPaths].sort().join("\n")).digest("hex");
console.log(JSON.stringify({ locations: Object.fromEntries(Object.entries(plan).map(([id, p]) => [id, { name: p.name, documents: p.documents, logins: p.logins.length, paths: p.paths.length }])), firestorePaths: allPaths.length, authAccounts: authList.length, skipped: problems }, null, 2));
if (!allPaths.length) die("nothing to delete.");

// backup coverage + exactness
if (!opt("backup")) die("--backup=<dir> is required.");
const bdir = opt("backup"); const ver = JSON.parse(readFileSync(join(bdir, "VERIFICATION.json"), "utf8"));
if (ver.status === "FAILED" || (ver.status !== "OK" && ver.problems.length)) die(`backup status ${ver.status} with problems.`);
const bman = JSON.parse(readFileSync(join(bdir, "MANIFEST.json"), "utf8"));
if (Date.now() - new Date(bman.createdAt).getTime() > 72 * 3600e3) die("backup is older than 72 hours.");
for (const f of bman.files) { const h = createHash("sha256"); await new Promise((res, rej) => createReadStream(join(bdir, f.name)).on("data", (x) => h.update(x)).on("end", res).on("error", rej)); if (h.digest("hex") !== f.sha256) die(`backup file ${f.name} changed.`); }
const want = new Set(allPaths); const stored = new Map(); const authFound = new Set();
for (const f of bman.files) for await (const line of createInterface({ input: createReadStream(join(bdir, f.name)), crlfDelay: Infinity })) {
  if (!line) continue;
  if (f.name === "auth-users.ndjson") { const u = JSON.parse(line); if (authList.includes(u.uid)) authFound.add(u.uid); continue; }
  const i = line.indexOf('"path":"'); const p = line.slice(i + 8, line.indexOf('"', i + 8)); if (want.has(p)) stored.set(p, JSON.parse(line));
}
const missing = allPaths.filter((p) => !stored.has(p)); if (missing.length) die(`${missing.length} planned documents are not in the backup, e.g. ${missing.slice(0, 3).join(", ")}.`);
if (authFound.size !== authList.length) die(`${authList.length - authFound.size} planned Auth accounts are not in the backup.`);
const changed = [];
for (const part of chunk(allPaths, 300)) (await db.getAll(...part.map((p) => db.doc(p)))).forEach((s, i) => { const b = stored.get(part[i]); if (!b.ghost && (!s.exists || JSON.stringify(encode(s.data())) !== JSON.stringify(b.data))) changed.push(part[i]); });
if (changed.length) die(`${changed.length} planned documents differ from the backup: ${changed.slice(0, 5).join(", ")}.`);
console.log(`Backup ${bdir}: all ${allPaths.length} documents and ${authList.length} Auth accounts present and identical to live.`);

if (!apply) {
  const f = writeBackup("empty-locations-manifest", { generatedAt: new Date().toISOString(), mode: "DRY RUN", pathsSha256: pathsSha, authSha256: authSha, skipped: problems, plan, authUids: authList, allPaths: [...allPaths].sort() });
  console.log(`\nDRY RUN - nothing deleted. Manifest: ${f}`); process.exit(0);
}
if (opt("confirm") !== PROJECT || !flag("i-understand-this-deletes-production-data")) die(`--apply needs --confirm=${PROJECT} and --i-understand-this-deletes-production-data.`);
if (problems.length && !flag("accept-skipped")) die("some items were skipped (listed above); add --accept-skipped to continue without them.");
const logFile = join("backups", `empty-locations-deleted-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
const order = [...allPaths].sort((a, b) => b.split("/").length - a.split("/").length || a.localeCompare(b));
for (const part of chunk(order, 400)) { const b = db.batch(); for (const p of part) b.delete(db.doc(p)); await b.commit(); appendFileSync(logFile, part.map((p) => `${new Date().toISOString()} DELETED ${p}`).join("\n") + "\n"); }
let ad = 0, af = 0; for (const part of chunk(authList, 100)) { const r = await auth.deleteUsers(part); ad += r.successCount; af += r.failureCount; appendFileSync(logFile, part.map((u) => `${new Date().toISOString()} AUTH-DELETE ${u}`).join("\n") + "\n"); }
let still = 0; for (const part of chunk(allPaths, 300)) for (const s of await db.getAll(...part.map((p) => db.doc(p)), { fieldMask: [] })) if (s.exists) still++;
const left = (await db.collection("locations").get()).docs.map((d) => d.get("name"));
console.log(`\nSummary: deleted ${allPaths.length} documents (still existing ${still}); Auth deleted ${ad}, failed ${af}.\nLocations left: ${left.join(", ")}\nLog: ${logFile}`);
process.exit(still || af ? 1 : 0);
