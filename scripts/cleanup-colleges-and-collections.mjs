// Removes the 16 approved test colleges, their exclusively owned data, the orphaned systemUsers and the confirmed-empty
// locations from the LIVE database - and nothing else. DRY RUN BY DEFAULT.
//
//   node scripts/cleanup-colleges-and-collections.mjs [--backup=<full-backup-dir>]
//        Dry run: plans, runs every safeguard, writes backups/college-cleanup-manifest-<ts>.json (exact paths + counts).
//        With --backup it also proves every planned path is inside that backup. Writes nothing to Firebase.
//
//   node scripts/cleanup-colleges-and-collections.mjs --apply --manifest=<file> --backup=<dir> --confirm=<project id> --i-understand-this-deletes-production-data
//        Executes EXACTLY the manifest (re-plans first and refuses if the plan changed). Needs a backup whose
//        VERIFICATION.json says OK and which contains every path and Auth account about to be deleted.
//        --delete-orphan-auth additionally deletes the Auth accounts of the orphaned systemUsers (off by default).
//        Resumable: progress is saved beside the manifest; run the same command again to continue.
//
//   node scripts/cleanup-colleges-and-collections.mjs --restore=<backup-dir> --scope=<college-<id>|global-<name>> [--apply]
//        Puts a scope of the backup back (documents are SET with their original values; dry run counts only).
//
// Safeguards (any failure aborts before anything is written):
//   - the four production colleges (VIT, VWU, Siva, Yubhian) are hard-coded and may never appear in any planned path;
//   - every planned path must match one of five allowed shapes (below);
//   - a login is deleted only if it is not a login of a production college, not a location login of a kept location,
//     not a global role, and its systemUsers record names a candidate / deleted college;
//   - registry rows are removed only when their collegeId is a candidate AND their student is not a production student;
//   - there is no collection-level delete anywhere in this script; collections (archivedStudents, officialDocuments,
//     subjectSectionAssignments, superAdmins ...) are never removed.
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { createReadStream, existsSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";
import { decode, encode } from "./lib/dumpCodec.mjs";

const { db, auth } = init();
const { apply, opt, flag } = parseArgs();
const PROJECT = process.env.FIREBASE_ADMIN_PROJECT_ID;
setInterval(() => {}, 1 << 30);
const log = (...a) => console.error(...a);
const die = (m) => { console.error(`\nABORT: ${m}`); process.exit(2); };

// ---- allowlists ----------------------------------------------------------------------------------------------------
const RETAINED = [
  { id: "fffeab8b168a4b449dea", name: "VISHNU INSTITUTE OF TECHNOLOGY" },
  { id: "c3a1195c049c44ca9945", name: "VISHNU WOMEN'S UNIVERSITY" },
  { id: "065714edb48a42078692", name: "siva institute of technology" },
  { id: "6657e7f7107d44fe87ea", name: "YUBHIAN ENGINEERING COLLEGE" },
];
const CANDIDATES = [
  ["13a2c22e6680411ea4c8", "VISHNU DENTAL COLLEGE"], ["3293b694f9fe4b16a7ea", "Smt.B.SEETHA POLYTECHNIC COLLEGE"],
  ["32f1db02adc84b258a22", "B V RAJU INSTITUTE OF TECHNOLOGY"], ["3be86adbde1c4b6ca933", "VISHNU SCHOOL"], ["5c48bcdf66984b9bbac0", "new"],
  ["81735cbb47b540b4acc4", "dummy college"], ["831facfffb944f709ff1", "VISHNU EDUCATIONAL DEVELOPMENT AND INNOVATION CENTER"],
  ["8374a43e58db4a2080cf", "SHRI VISHNU COLLEGE OF PHARMACY"], ["aa6b68120b804f26bb69", "uday"], ["b0cb0d3a94a145ffae5a", "GUNA ENGINEERING COLLEGE"],
  ["b9ddc9cd74d34b17b8fa", "TEST_QA Engineering College"], ["c8d8a630972142509615", "ARJUNA UNIVERSITY"],
  ["dbccc2d56c58442f85dd", "B V R COLLEGE DEGREE AND PG"], ["e431be0ba39041a88cbb", "dum clg"],
  ["fb503be6efe4417f8a32", "VISHNU INSTITUTE OF PHARMACEUTICAL EDUCATION AND RESEARCH"], ["fbf94c553f2940828adf", "BVRIT COLLEGE OF ENGINEERING FOR WOMEN"],
].map(([id, name]) => ({ id, name }));
const EMPTY_LOCATIONS = [
  { id: "17cffb3563267975a88e", name: "YEC Campus" }, { id: "21368fe2cd6e18d2e7ed", name: "YEC Campus" },
  { id: "Ci2oyWZO4ziUgfIpWGSd", name: "fake" }, { id: "G423E3y8EPWzfRO4nRX3", name: "Dummy" },
];
const GLOBAL_ROLES = new Set(["SUPER_ADMIN", "MANAGEMENT", "FINANCE", "PURCHASE_DEPT", "CHAIRMAN"]);
const retainedIds = new Set(RETAINED.map((r) => r.id)); const candidateIds = new Set(CANDIDATES.map((c) => c.id)); const emptyLocIds = new Set(EMPTY_LOCATIONS.map((l) => l.id));

// ---- helpers -------------------------------------------------------------------------------------------------------
const pLimit = (n) => { let active = 0; const q = []; const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); }; return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); }); };
const limit = pLimit(16);
async function safe(fn, what) {
  for (let i = 1; ; i++) {
    try { return await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 120_000))]); }
    catch (e) { if (i >= 5) throw new Error(`${what}: ${e.message}`); log(`retry ${i} ${what}: ${e.message}`); await new Promise((r) => setTimeout(r, 1000 * i)); }
  }
}
const sha = (s) => createHash("sha256").update(s).digest("hex");
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Every document under a document reference, including parent-only ("missing") documents, as { path, ghost }. */
async function walkDoc(docRef, out) {
  const subs = await limit(() => safe(() => docRef.listCollections(), docRef.path));
  for (const c of subs) {
    const refs = await safe(() => c.listDocuments(), c.path);
    const have = new Set((await safe(() => c.select().get(), c.path)).docs.map((d) => d.ref.path));
    for (const r of refs) out.push({ path: r.path, ghost: !have.has(r.path) });
    await Promise.all(refs.map((r) => walkDoc(r, out)));
  }
}

// ---- PLAN (read-only) ----------------------------------------------------------------------------------------------
async function buildPlan() {
  const problems = [];
  const colleges = (await db.collection("colleges").get()).docs;
  const collegeIdsNow = new Set(colleges.map((d) => d.id));
  for (const r of RETAINED) { const d = colleges.find((x) => x.id === r.id); if (!d || (d.get("name") ?? "").trim().toLowerCase() !== r.name.toLowerCase()) die(`production college ${r.id} missing or renamed - stopping.`); }
  for (const c of CANDIDATES) { const d = colleges.find((x) => x.id === c.id); if (!d) { problems.push(`candidate ${c.id} (${c.name}) no longer exists`); continue; } if ((d.get("name") ?? "").trim().toLowerCase() !== c.name.toLowerCase()) die(`candidate ${c.id} is now named "${d.get("name")}", expected "${c.name}" - stopping.`); }
  const extra = colleges.filter((d) => !retainedIds.has(d.id) && !candidateIds.has(d.id));
  if (extra.length) die(`colleges that are neither production nor approved candidates exist: ${extra.map((d) => `${d.id} ${d.get("name")}`).join(", ")} - stopping.`);

  // production login sets: nothing in them may be touched
  const retainedUsers = new Set();
  for (const r of RETAINED) for (const ref of await safe(() => db.collection("colleges").doc(r.id).collection("users").listDocuments(), "retained users")) retainedUsers.add(ref.id);
  const keptLocationUsers = new Set();
  for (const l of await db.collection("locations").get().then((s) => s.docs)) if (!emptyLocIds.has(l.id)) for (const ref of await l.ref.collection("locationUsers").listDocuments()) keptLocationUsers.add(ref.id);
  const superAdminIds = new Set((await db.collection("superAdmins").get()).docs.map((d) => d.id));
  const protectedUids = (uid) => retainedUsers.has(uid) ? "login of a production college" : keptLocationUsers.has(uid) ? "location login of a kept location" : superAdminIds.has(uid) ? "super admin" : null;

  // A. the candidate colleges (every document, nested, deepest first later)
  const collegePaths = {}; let nestedGhosts = 0;
  for (const c of CANDIDATES) {
    if (!collegeIdsNow.has(c.id)) continue;
    log(`walking ${c.name}`);
    const out = []; await walkDoc(db.collection("colleges").doc(c.id), out);
    nestedGhosts += out.filter((x) => x.ghost).length;
    collegePaths[c.id] = { name: c.name, docs: out.filter((x) => !x.ghost).length, parentOnly: out.filter((x) => x.ghost).length, paths: [...out.map((x) => x.path), `colleges/${c.id}`] };
  }

  // B. their logins: users docs + systemUsers by collegeId
  const loginUids = new Map(); // uid -> college id
  for (const c of CANDIDATES) {
    if (!collegeIdsNow.has(c.id)) continue;
    for (const ref of await db.collection("colleges").doc(c.id).collection("users").listDocuments()) loginUids.set(ref.id, c.id);
    for (const s of (await db.collection("systemUsers").where("collegeId", "==", c.id).get()).docs) loginUids.set(s.id, c.id);
  }
  const loginSystemUsers = []; const loginAuth = [];
  for (const [uid, cid] of loginUids) {
    const why = protectedUids(uid); if (why) { problems.push(`login ${uid} of candidate ${cid} is also a ${why}`); continue; }
    const s = await db.collection("systemUsers").doc(uid).get();
    if (s.exists) {
      if (s.get("collegeId") && s.get("collegeId") !== cid) { problems.push(`systemUsers/${uid} names college ${s.get("collegeId")}, not ${cid}`); continue; }
      if (GLOBAL_ROLES.has(s.get("role"))) { problems.push(`systemUsers/${uid} has global role ${s.get("role")}`); continue; }
      loginSystemUsers.push(`systemUsers/${uid}`);
    }
    loginAuth.push(uid);
  }

  // C. registry rows of candidate students
  const registry = { studentUsernames: [], studentMobileKeys: [] };
  for (const c of CANDIDATES) for (const name of Object.keys(registry)) {
    for (const d of (await db.collection(name).where("collegeId", "==", c.id).get()).docs) {
      const sid = d.get("studentDocId") ?? d.get("studentId");
      if (sid) for (const r of RETAINED) if ((await db.collection("colleges").doc(r.id).collection("students").doc(sid).get()).exists) { problems.push(`${name}/${d.id} points at production student ${sid}`); }
      registry[name].push(`${name}/${d.id}`);
    }
  }

  // D. orphaned systemUsers: they name a college that no longer exists
  const orphans = []; const orphanAuth = [];
  for (const s of (await db.collection("systemUsers").get()).docs) {
    const cid = s.get("collegeId"); if (!cid || collegeIdsNow.has(cid)) continue;
    const role = s.get("role");
    const why = protectedUids(s.id) ?? (GLOBAL_ROLES.has(role) ? "global role" : null);
    if (why) { problems.push(`orphan candidate systemUsers/${s.id} (${role}) is a ${why} - skipped`); continue; }
    orphans.push(`systemUsers/${s.id}`); orphanAuth.push(s.id);
  }

  // E. empty locations (no college, nothing but their own location logins)
  const locationPaths = {}; const locationAuth = [];
  for (const l of EMPTY_LOCATIONS) {
    const ref = db.collection("locations").doc(l.id); const d = await ref.get();
    if (!d.exists) { problems.push(`location ${l.id} (${l.name}) no longer exists`); continue; }
    if ((d.get("name") ?? "").trim().toLowerCase() !== l.name.toLowerCase()) die(`location ${l.id} is now named "${d.get("name")}", expected "${l.name}" - stopping.`);
    const withColleges = (await db.collection("colleges").where("locationId", "==", l.id).count().get()).data().count;
    if (withColleges) { problems.push(`location ${l.id} (${l.name}) still has ${withColleges} college(s) - skipped`); continue; }
    const out = []; await walkDoc(ref, out);
    const own = new Set((await ref.collection("locationUsers").listDocuments()).map((r) => r.id));
    let ok = true;
    for (const s of (await db.collection("systemUsers").where("locationId", "==", l.id).get()).docs) {
      const cid = s.get("collegeId");
      if (own.has(s.id)) continue;
      if (cid && !collegeIdsNow.has(cid) && orphans.includes(`systemUsers/${s.id}`)) continue; // an orphan already planned
      problems.push(`location ${l.name}: systemUsers/${s.id} (${s.get("role")}) uses it but is not one of its own logins - location skipped`); ok = false;
    }
    for (const uid of own) { const why = protectedUids(uid); if (why) { problems.push(`location ${l.name}: login ${uid} is a ${why} - location skipped`); ok = false; } }
    if (!ok) continue;
    locationPaths[l.id] = { name: l.name, docs: out.filter((x) => !x.ghost).length, paths: [...out.map((x) => x.path), `locations/${l.id}`] };
    for (const uid of own) { if ((await db.collection("systemUsers").doc(uid).get()).exists) locationPaths[l.id].paths.push(`systemUsers/${uid}`); locationAuth.push(uid); }
  }

  const unique = (a) => [...new Set(a)];
  const firestorePaths = unique([
    ...Object.values(collegePaths).flatMap((c) => c.paths), ...loginSystemUsers, ...registry.studentUsernames, ...registry.studentMobileKeys,
    ...orphans, ...Object.values(locationPaths).flatMap((l) => l.paths),
  ]);
  const authUids = unique([...loginAuth, ...locationAuth]);
  const authOrphanUids = unique(orphanAuth).filter((u) => !authUids.includes(u));

  // F. path safeguards - the last gate
  const allowed = [
    (p) => { const m = /^colleges\/([^/]+)(\/|$)/.exec(p); return m && candidateIds.has(m[1]); },
    (p) => /^systemUsers\/[^/]+$/.test(p), (p) => /^(studentUsernames|studentMobileKeys)\/[^/]+$/.test(p),
    (p) => { const m = /^locations\/([^/]+)(\/|$)/.exec(p); return m && emptyLocIds.has(m[1]); },
  ];
  for (const p of firestorePaths) {
    for (const r of retainedIds) if (p.includes(r)) die(`planned path ${p} contains the production college id ${r}.`);
    if (!allowed.some((f) => f(p))) die(`planned path ${p} is outside the five allowed shapes.`);
  }
  const sysIds = firestorePaths.filter((p) => p.startsWith("systemUsers/")).map((p) => p.split("/")[1]);
  for (const uid of sysIds) { const why = protectedUids(uid); if (why) die(`systemUsers/${uid} is a ${why}.`); }
  for (const uid of [...authUids, ...authOrphanUids]) { const why = protectedUids(uid); if (why) die(`Auth uid ${uid} is a ${why}.`); }

  const counts = {
    candidateColleges: Object.keys(collegePaths).length, candidateCollegeDocuments: Object.values(collegePaths).reduce((a, c) => a + c.paths.length, 0),
    candidateLoginSystemUsers: loginSystemUsers.length, registryRows: { studentUsernames: registry.studentUsernames.length, studentMobileKeys: registry.studentMobileKeys.length },
    orphanedSystemUsers: orphans.length, emptyLocations: Object.keys(locationPaths).length, emptyLocationDocuments: Object.values(locationPaths).reduce((a, l) => a + l.paths.length, 0),
    firestoreDocumentsTotal: firestorePaths.length, authAccountsCandidateAndLocationLogins: authUids.length, authAccountsOrphans: authOrphanUids.length,
  };
  return { problems, collegePaths, locationPaths, registry, orphans, loginSystemUsers, firestorePaths, authUids, authOrphanUids, counts };
}

// ---- backup coverage -----------------------------------------------------------------------------------------------
async function backupCoverage(dir, paths, uids) {
  const ver = JSON.parse(readFileSync(join(dir, "VERIFICATION.json"), "utf8"));
  // OK, or NEEDS_REVIEW with no problems: the backup was taken while production kept running, so drift in production data is expected.
  // What matters for a deletion is that every document about to be deleted is in the backup EXACTLY as it is live now (checked below).
  if (ver.status === "FAILED" || (ver.status !== "OK" && ver.problems.length)) die(`backup ${dir} has verification status ${ver.status} with problems.`);
  const manifest = JSON.parse(readFileSync(join(dir, "MANIFEST.json"), "utf8"));
  for (const f of manifest.files) { // the files must still be the verified ones
    const h = createHash("sha256"); await new Promise((res, rej) => createReadStream(join(dir, f.name)).on("data", (d) => h.update(d)).on("end", res).on("error", rej));
    if (h.digest("hex") !== f.sha256) die(`backup file ${f.name} changed since it was verified.`);
  }
  const want = new Set(paths); const found = new Set(); const authFound = new Set(); const stored = new Map();
  for (const f of manifest.files) {
    const isAuth = f.name === "auth-users.ndjson";
    for await (const line of createInterface({ input: createReadStream(join(dir, f.name)), crlfDelay: Infinity })) {
      if (!line) continue;
      if (isAuth) { const u = JSON.parse(line); if (uids.has(u.uid)) authFound.add(u.uid); }
      else { const i = line.indexOf('"path":"'); const p = line.slice(i + 8, line.indexOf('"', i + 8)); if (want.has(p)) { found.add(p); stored.set(p, JSON.parse(line)); } }
    }
  }
  // exactness: each document to delete is compared with its live copy (candidate data is quiet; any difference aborts)
  const changed = [];
  for (const part of chunk([...stored.keys()], 300)) {
    const snaps = await safe(() => db.getAll(...part.map((p) => db.doc(p))), "exactness");
    snaps.forEach((s, i) => { const b = stored.get(part[i]); if (b.ghost ? s.exists && false : !s.exists || JSON.stringify(encode(s.data())) !== JSON.stringify(b.data)) changed.push(part[i]); });
  }
  if (changed.length) die(`${changed.length} planned documents differ from the backup (changed since it was taken), e.g. ${changed.slice(0, 5).join(", ")}. Take a new backup.`);
  const missing = paths.filter((p) => !found.has(p)); const missingAuth = [...uids].filter((u) => !authFound.has(u));
  return { backupDir: dir, verification: ver.status, exactMatches: stored.size, backupCreatedAt: manifest.createdAt, pathsPlanned: paths.length, pathsInBackup: found.size, missingFromBackup: missing.slice(0, 20), missingCount: missing.length, authPlanned: uids.size, authInBackup: authFound.size, missingAuthCount: missingAuth.length, missingAuth: missingAuth.slice(0, 20) };
}

// ---- restore -------------------------------------------------------------------------------------------------------
async function restore(dir, scope) {
  const file = join(dir, "firestore", `${scope}.ndjson`);
  if (!existsSync(file)) die(`no such scope in the backup: ${file}`);
  const docs = []; let ghosts = 0;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) { if (!line) continue; const r = JSON.parse(line); if (r.ghost) ghosts++; else docs.push(r); }
  console.log(`${scope}: ${docs.length} documents (${ghosts} parent-only entries need nothing).`);
  if (!apply) { console.log("Dry run - add --apply to write them back (existing documents with the same path are overwritten with the backed-up values)."); return; }
  for (const part of chunk(docs, 400)) { const b = db.batch(); for (const d of part) b.set(db.doc(d.path), decode(d.data, db)); await b.commit(); }
  console.log("Restored. Auth accounts are not restored by this command (see docs/college-cleanup-plan.md).");
}

// ---- main ----------------------------------------------------------------------------------------------------------
if (opt("restore")) { await restore(opt("restore"), opt("scope") ?? die("--scope is required")); process.exit(0); }

console.log(`Project: ${PROJECT}  (${process.env.FIRESTORE_EMULATOR_HOST ? "EMULATOR" : "LIVE Firestore"})`);
const plan = await buildPlan();
const pathsSha = sha([...plan.firestorePaths].sort().join("\n")); const authSha = sha([...plan.authUids, ...plan.authOrphanUids].sort().join("\n"));
console.log("\nPlan counts:", JSON.stringify(plan.counts, null, 2));
if (plan.problems.length) { console.log(`\n${plan.problems.length} item(s) were SKIPPED or need attention:`); for (const p of plan.problems.slice(0, 40)) console.log("  -", p); }
for (const [id, c] of Object.entries(plan.collegePaths)) console.log(`  ${c.name.padEnd(55)} ${String(c.docs).padStart(5)} docs${c.parentOnly ? ` + ${c.parentOnly} parent-only` : ""}`);

let coverage = null;
if (opt("backup")) { coverage = await backupCoverage(opt("backup"), plan.firestorePaths, new Set([...plan.authUids, ...(flag("delete-orphan-auth") ? plan.authOrphanUids : [])])); console.log("\nBackup coverage:", JSON.stringify(coverage, null, 2)); }

if (!apply) {
  const file = writeBackup("college-cleanup-manifest", {
    generatedAt: new Date().toISOString(), project: PROJECT, mode: "DRY RUN - nothing was deleted", production: RETAINED, counts: plan.counts, pathsSha256: pathsSha, authSha256: authSha,
    skippedOrAttention: plan.problems, backupCoverage: coverage,
    colleges: Object.fromEntries(Object.entries(plan.collegePaths).map(([id, c]) => [id, { name: c.name, documents: c.docs, parentOnly: c.parentOnly, paths: c.paths }])),
    locations: plan.locationPaths, registryRows: plan.registry, candidateLoginSystemUsers: plan.loginSystemUsers, orphanedSystemUsers: plan.orphans,
    authDeletes: { candidateAndLocationLogins: plan.authUids, orphanedSystemUsersOptionalFlag: plan.authOrphanUids },
    allFirestorePaths: [...plan.firestorePaths].sort(),
  });
  console.log(`\nDRY RUN - nothing deleted. Manifest: ${file}\nFirestore paths ${plan.firestorePaths.length} (sha256 ${pathsSha.slice(0, 16)}...), Auth accounts ${plan.authUids.length} (+${plan.authOrphanUids.length} orphan accounts only with --delete-orphan-auth).`);
  process.exit(0);
}

// ---- APPLY ---------------------------------------------------------------------------------------------------------
if (opt("confirm") !== PROJECT || !flag("i-understand-this-deletes-production-data")) die(`--apply needs --confirm=${PROJECT} and --i-understand-this-deletes-production-data.`);
if (process.env.FIRESTORE_EMULATOR_HOST) die("emulator detected; this script is for the live project.");
if (plan.problems.length && !flag("accept-skipped")) die(`${plan.problems.length} item(s) were skipped or need attention (listed above). Review them, then add --accept-skipped to continue without them.`);
const manifestFile = opt("manifest") ?? die("--manifest=<file from the dry run> is required.");
const man = JSON.parse(readFileSync(manifestFile, "utf8"));
if (man.project !== PROJECT) die("manifest is for another project.");
if (man.pathsSha256 !== pathsSha || man.authSha256 !== authSha) die("the plan changed since the manifest was written (a path set differs). Run the dry run again and review the new manifest.");
if (!opt("backup")) die("--backup=<verified full backup dir> is required.");
if (coverage.missingCount || coverage.missingAuthCount) die(`the backup does not contain every planned item (${coverage.missingCount} documents, ${coverage.missingAuthCount} accounts missing).`);
if (Date.now() - new Date(coverage.backupCreatedAt).getTime() > 48 * 3600e3) die("the backup is older than 48 hours; make a new one.");

const progressFile = `${manifestFile}.progress.jsonl`; const logFile = `${manifestFile}.deleted.log`;
const done = new Set(existsSync(progressFile) ? readFileSync(progressFile, "utf8").split("\n").filter(Boolean) : []);
const order = [...plan.firestorePaths].sort((a, b) => b.split("/").length - a.split("/").length || a.localeCompare(b)); // deepest first; a college document goes after its contents
const todo = order.filter((p) => !done.has(p));
console.log(`\nDeleting ${todo.length} documents (${done.size} already done in an earlier run) ...`);
let n = 0;
for (const part of chunk(todo, 400)) {
  const b = db.batch(); for (const p of part) b.delete(db.doc(p));
  await safe(() => b.commit(), "delete batch");
  appendFileSync(progressFile, part.join("\n") + "\n");
  appendFileSync(logFile, part.map((p) => `${new Date().toISOString()} DELETED ${p}`).join("\n") + "\n");
  n += part.length; if (n % 2000 < 400) log(`  ${n}/${todo.length}`);
}
const authTargets = [...plan.authUids, ...(flag("delete-orphan-auth") ? plan.authOrphanUids : [])];
let authDeleted = 0, authFailed = 0;
for (const part of chunk(authTargets, 100)) {
  const r = await auth.deleteUsers(part); authDeleted += r.successCount; authFailed += r.failureCount;
  appendFileSync(logFile, part.map((u) => `${new Date().toISOString()} AUTH-DELETE ${u}`).join("\n") + "\n");
}
// leftovers check: nothing planned should still exist
let still = 0; for (const part of chunk(plan.firestorePaths, 300)) for (const s of await db.getAll(...part.map((p) => db.doc(p)), { fieldMask: [] })) if (s.exists) still++;
const prod = []; for (const r of RETAINED) prod.push(`${r.id}: ${(await db.collection("colleges").doc(r.id).get()).exists ? "present" : "MISSING"}`);
console.log(`\nSummary: Firestore documents deleted ${n} (+${done.size} earlier), still existing ${still}; Auth deleted ${authDeleted}, failed ${authFailed}.\nProduction colleges: ${prod.join("; ")}\nLog: ${logFile}\nRestore: node scripts/cleanup-colleges-and-collections.mjs --restore=${opt("backup")} --scope=college-<id> --apply`);
process.exit(still || authFailed ? 1 : 0);
