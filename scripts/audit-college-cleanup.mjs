// READ-ONLY audit for the test-college / unused-collection clean-up. It never writes to Firestore, Auth or Storage.
//
//   node scripts/audit-college-cleanup.mjs                  full audit -> backups/college-cleanup-audit-<ts>.json (+ prints a summary)
//   node scripts/audit-college-cleanup.mjs --skip-storage   skip the Storage listing
//   node scripts/audit-college-cleanup.mjs --skip-walk      skip the full walk of the deletion candidates (counts only)
//
// What it reports (see docs/college-cleanup-plan.md for the readable version):
//   1. every college (id, name, location, category) and whether it is on the KEEP allowlist
//   2. per college: document count of every subcollection (count() aggregation - cheap), and for the deletion
//      candidates a FULL recursive walk (listDocuments, so "missing" parent docs with children are found too)
//   3. global collections: documents that belong to each college (collegeId) - registries, systemUsers, audit logs ...
//   4. Firebase Auth accounts of the candidates' logins, and which of them are SHARED with a retained college
//   5. Storage files per top-level prefix, and files whose path names a candidate college
//   6. collection inventory with source-code evidence (is the name used in src/, functions/, scripts/, rules?)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { getStorage } from "firebase-admin/storage";
import { init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";

// The four colleges that stay. Matched by document id AND checked against the name, so a mistake in either stops the run.
export const KEEP = [
  { id: "fffeab8b168a4b449dea", name: "VISHNU INSTITUTE OF TECHNOLOGY", short: "VIT" },
  { id: "c3a1195c049c44ca9945", name: "VISHNU WOMEN'S UNIVERSITY", short: "VWU" },
  { id: "065714edb48a42078692", name: "siva institute of technology", short: "Siva" },
  { id: "6657e7f7107d44fe87ea", name: "YUBHIAN ENGINEERING COLLEGE", short: "Yubhian" },
];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { db, auth } = init();
const { flag } = parseArgs();
const keepIds = new Set(KEEP.map((k) => k.id));
const pLimit = (n) => { let active = 0; const q = []; const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); }; return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); }); };
const limit = pLimit(8);
const pattern = (path) => path.split("/").map((s, i) => (i % 2 === 1 ? "{id}" : s)).join("/");
const log = (...a) => console.error(...a); // progress to stderr, results to the JSON
setInterval(() => {}, 1 << 30); // keep the process alive; a stalled Firestore call is retried below instead of ending the run
/** One Firestore read with a 60 s timeout and 4 attempts. */
async function safe(fn, what) {
  for (let i = 1; ; i++) {
    try { return await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 60_000))]); }
    catch (e) { if (i >= 4) throw new Error(`${what}: ${e.message}`); log(`  retry ${i} ${what}: ${e.message}`); }
  }
}

// ---- 1. colleges ---------------------------------------------------------------------------------------------------
const collegeDocs = (await db.collection("colleges").get()).docs;
const colleges = collegeDocs.map((d) => {
  const x = d.data();
  return { id: d.id, name: x.name ?? null, locationId: x.locationId ?? null, category: x.collegeCategory ?? "MAIN", createdAt: x.createdAt?.toDate?.().toISOString?.() ?? null, keep: keepIds.has(d.id) };
});
for (const k of KEEP) {
  const c = colleges.find((x) => x.id === k.id);
  if (!c) throw new Error(`Allowlisted college ${k.short} (${k.id}) not found - stopping.`);
  if (c.name?.trim().toLowerCase() !== k.name.toLowerCase()) throw new Error(`Allowlisted id ${k.id} is named "${c.name}", expected "${k.name}" - stopping.`);
}
const candidates = colleges.filter((c) => !c.keep);
log(`Colleges: ${colleges.length} (${KEEP.length} kept, ${candidates.length} candidates)`);

// ---- 2. per-college subcollection counts + full walk of candidates ------------------------------------------------
async function topCounts(collegeId) {
  const refs = await db.collection("colleges").doc(collegeId).listCollections();
  const out = {};
  await Promise.all(refs.map((r) => limit(async () => { out[r.id] = (await r.count().get()).data().count; })));
  return Object.fromEntries(Object.entries(out).sort());
}

/** Full walk: every document (including "missing" ones that only hold subcollections), counted per path pattern. */
async function walk(collegeId) {
  const byPattern = {}; const ghosts = {}; let docs = 0;
  async function visitCollection(colRef) {
    const refs = await safe(() => colRef.listDocuments(), colRef.path); // includes missing documents that have subcollections
    const existing = new Set((await safe(() => colRef.select().get(), colRef.path)).docs.map((d) => d.ref.path)); // ids only, no fields
    const p = pattern(colRef.path);
    byPattern[p] ??= { docs: 0, missingParents: 0 };
    await Promise.all(refs.map(async (r) => {
      if (existing.has(r.path)) { byPattern[p].docs++; docs++; } else { byPattern[p].missingParents++; ghosts[r.path] = true; }
      const subs = await limit(() => safe(() => r.listCollections(), r.path)); // only the leaf call is limited (no nested waiting)
      for (const s of subs) await visitCollection(s);
    }));
  }
  const top = await db.collection("colleges").doc(collegeId).listCollections();
  for (const c of top) await visitCollection(c);
  return { totalDocuments: docs, byPattern: Object.fromEntries(Object.entries(byPattern).sort()), missingParentDocs: Object.keys(ghosts).length };
}

const perCollege = {};
for (const c of colleges) {
  log(`Counting ${c.name} ...`);
  const entry = { ...c, topLevel: await topCounts(c.id) };
  entry.topLevelTotal = Object.values(entry.topLevel).reduce((a, b) => a + b, 0);
  if (!c.keep && !flag("skip-walk")) { log(`  walking ${c.name} (candidate) ...`); entry.walk = await walk(c.id); }
  perCollege[c.id] = entry;
}

// sampled nested names inside retained colleges (so the inventory sees e.g. whatsappRuns/{id}/messages)
const nestedSeen = {};
for (const k of KEEP) {
  for (const name of Object.keys(perCollege[k.id].topLevel)) {
    const sample = await db.collection("colleges").doc(k.id).collection(name).limit(5).get();
    for (const d of sample.docs) for (const s of await d.ref.listCollections()) { const p = `${name}/{id}/${s.id}`; nestedSeen[p] ??= new Set(); nestedSeen[p].add(k.short); }
  }
}

// ---- 3. global collections ----------------------------------------------------------------------------------------
const GLOBAL = (await db.listCollections()).map((c) => c.id).filter((n) => n !== "colleges");
const globals = {};
for (const name of GLOBAL) {
  const total = (await db.collection(name).count().get()).data().count;
  const g = { total, byCollege: {}, withoutCollegeId: null, sampleFields: null };
  const sample = await db.collection(name).limit(1).get();
  g.sampleFields = sample.empty ? [] : Object.keys(sample.docs[0].data()).slice(0, 25);
  if (g.sampleFields.includes("collegeId")) {
    let withId = 0;
    for (const c of colleges) {
      const n = (await db.collection(name).where("collegeId", "==", c.id).count().get()).data().count;
      if (n) { g.byCollege[c.id] = n; withId += n; }
    }
    g.withoutCollegeId = total - withId; // other college ids (deleted earlier) or no id at all
  }
  globals[name] = g;
  log(`Global ${name}: ${total}`);
}
// locations: which locations hold only candidate colleges
const locations = {};
for (const l of (await db.collection("locations").get()).docs) {
  const subs = await l.ref.listCollections();
  const counts = {}; for (const s of subs) counts[s.id] = (await s.count().get()).data().count;
  const its = colleges.filter((c) => c.locationId === l.id);
  locations[l.id] = { name: l.get("name") ?? null, colleges: its.map((c) => ({ id: c.id, name: c.name, keep: c.keep })), keepsACollege: its.some((c) => c.keep), subcollections: counts };
}

// ---- 4. Firebase Auth: logins of the candidates, shared or not ----------------------------------------------------
const uidsOf = async (collegeId) => (await db.collection("colleges").doc(collegeId).collection("users").listDocuments()).map((r) => r.id);
const keptUids = new Set();
for (const k of KEEP) for (const u of await uidsOf(k.id)) keptUids.add(u);
for (const s of (await db.collection("systemUsers").get()).docs) { const cid = s.get("collegeId"); if (!cid || keepIds.has(cid)) keptUids.add(s.id); } // global roles + retained
const authReport = {};
for (const c of candidates) {
  const uids = await uidsOf(c.id);
  const shared = uids.filter((u) => keptUids.has(u));
  const sysOnly = [];
  for (const s of (await db.collection("systemUsers").where("collegeId", "==", c.id).get()).docs) if (!uids.includes(s.id)) sysOnly.push(s.id);
  const all = [...new Set([...uids, ...sysOnly])];
  let existsInAuth = 0; const notInAuth = [];
  for (let i = 0; i < all.length; i += 100) {
    const r = await auth.getUsers(all.slice(i, i + 100).map((uid) => ({ uid })));
    existsInAuth += r.users.length; for (const nf of r.notFound) notInAuth.push(nf.uid);
  }
  authReport[c.id] = { name: c.name, loginDocs: uids.length, systemUsersOnly: sysOnly.length, existsInAuth, missingFromAuth: notInAuth.length, sharedWithRetained: shared, deletableAuthUids: all.filter((u) => !keptUids.has(u)).length };
}
let authTotal = 0; { let t; do { const r = await auth.listUsers(1000, t); authTotal += r.users.length; t = r.pageToken; } while (t); }

// ---- 5. Storage ----------------------------------------------------------------------------------------------------
let storage = { skipped: true };
if (!flag("skip-storage")) {
  try {
    const bucket = getStorage().bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${process.env.FIREBASE_ADMIN_PROJECT_ID}.appspot.com`);
    const [files] = await bucket.getFiles({ autoPaginate: true });
    const byPrefix = {}; const naming = {};
    for (const f of files) {
      const top = f.name.split("/")[0]; const size = Number(f.metadata.size ?? 0);
      byPrefix[top] ??= { files: 0, bytes: 0 }; byPrefix[top].files++; byPrefix[top].bytes += size;
      for (const c of colleges) if (f.name.includes(c.id)) { naming[c.id] ??= { files: 0, bytes: 0, prefixes: {} }; naming[c.id].files++; naming[c.id].bytes += size; naming[c.id].prefixes[top] = (naming[c.id].prefixes[top] ?? 0) + 1; }
    }
    storage = { bucket: bucket.name, totalFiles: files.length, byPrefix: Object.fromEntries(Object.entries(byPrefix).sort()), pathsNamingACollege: naming, note: "Only paths that contain a college id can be attributed; photos / resumes saved under user or record ids need the Firestore url fields to be mapped." };
  } catch (e) { storage = { error: String(e.message ?? e) }; }
}

// ---- 6. collection inventory with source evidence -----------------------------------------------------------------
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "backups", "lib-out", "dist", "coverage", "playwright-report", "test-results"]);
const files = [];
(function scan(dir) {
  for (const n of readdirSync(dir)) {
    if (SKIP_DIRS.has(n)) continue;
    const p = join(dir, n); const s = statSync(p);
    if (s.isDirectory()) scan(p); else if (/\.(ts|tsx|mjs|js|cjs|mts|json|rules)$/.test(n) && s.size < 2_000_000) files.push(p);
  }
})(root);
const usage = new Map(); // quoted word -> Set(files)
for (const f of files) {
  const rel = relative(root, f).replaceAll("\\", "/");
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/["'`]([A-Za-z][A-Za-z0-9_]{2,60})["'`]/g)) { let s = usage.get(m[1]); if (!s) usage.set(m[1], (s = new Set())); s.add(rel); }
  for (const m of text.matchAll(/\/(?:\{[^}/]+\}|\$\{[^}]+\})\/([A-Za-z][A-Za-z0-9_]+)/g)) { let s = usage.get(m[1]); if (!s) usage.set(m[1], (s = new Set())); s.add(rel); } // rules: match /x/{id}/name/..., template paths
}
const evidence = (name) => { const s = usage.get(name); if (!s) return { files: 0, inSrc: false, inFunctions: false, inScriptsOnly: false, inRules: false, sample: [] }; const arr = [...s]; return { files: arr.length, inSrc: arr.some((f) => f.startsWith("src/")), inFunctions: arr.some((f) => f.startsWith("functions/")), inScriptsOnly: arr.every((f) => f.startsWith("scripts/")), inRules: arr.includes("firestore.rules"), sample: arr.slice(0, 3) }; };

const inventory = {};
const subNames = new Set();
for (const c of colleges) for (const n of Object.keys(perCollege[c.id].topLevel)) subNames.add(n);
for (const n of subNames) {
  const perKeep = {}; let keepTotal = 0, candTotal = 0, collegesHolding = 0;
  for (const c of colleges) { const v = perCollege[c.id].topLevel[n] ?? 0; if (v) collegesHolding++; if (c.keep) { perKeep[KEEP.find((k) => k.id === c.id).short] = v; keepTotal += v; } else candTotal += v; }
  inventory[`colleges/{id}/${n}`] = { scope: "per-college", retainedDocs: keepTotal, retainedByCollege: perKeep, candidateDocs: candTotal, collegesHolding, evidence: evidence(n) };
}
for (const [p, set] of Object.entries(nestedSeen)) inventory[`colleges/{id}/${p}`] = { scope: "nested (sampled in retained colleges)", seenIn: [...set], evidence: evidence(p.split("/").pop()) };
for (const c of candidates) for (const [p, v] of Object.entries(perCollege[c.id].walk?.byPattern ?? {})) {
  const key = p.replace(/^colleges\/\{id\}\//, "colleges/{id}/");
  const k = key.startsWith("colleges/") ? key : `colleges/{id}/${key}`;
  if (p.split("/").length > 4) { inventory[k] ??= { scope: "nested (walked in candidates)", candidateDocs: 0, evidence: evidence(p.split("/").pop()) }; inventory[k].candidateDocs = (inventory[k].candidateDocs ?? 0) + v.docs; }
}
for (const n of GLOBAL) inventory[n] = { scope: "global", total: globals[n].total, byCollege: globals[n].byCollege, evidence: evidence(n) };

const out = { generatedAt: new Date().toISOString(), project: process.env.FIREBASE_ADMIN_PROJECT_ID, emulator: process.env.FIRESTORE_EMULATOR_HOST ?? null, keep: KEEP, colleges: perCollege, globals, locations, auth: { totalAccountsInProject: authTotal, perCandidate: authReport, retainedLoginUids: keptUids.size }, storage, inventory, sourceFilesScanned: files.length };
const file = writeBackup("college-cleanup-audit", out);
console.log(`\nAudit written (read-only run): ${file}`);
console.log(`Project: ${out.project}  emulator: ${out.emulator ?? "no (LIVE Firestore)"}`);
console.log("\nCollege                                   keep  topLevelDocs  walkedDocs");
for (const c of colleges) console.log(`${(c.name ?? "").padEnd(42)}${c.keep ? "KEEP" : "    "}  ${String(perCollege[c.id].topLevelTotal).padStart(11)}  ${String(perCollege[c.id].walk?.totalDocuments ?? "-").padStart(10)}`);
process.exit(0);
