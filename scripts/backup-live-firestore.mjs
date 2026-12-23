// FULL logical backup of the live Firestore database (every collection, every nested subcollection, including
// "missing" parent documents that only hold subcollections) + every Firebase Auth account, with verification.
// READ-ONLY on Firebase: it only reads. It writes files under backups/full-<timestamp>/ (git-ignored; personal data).
//
//   node scripts/backup-live-firestore.mjs                 run the backup, then verify it
//   node scripts/backup-live-firestore.mjs --verify=<dir>  verify an existing backup folder again (no new reads of the walk)
//
// Why this and not `gcloud firestore export`: the service account in .env has no datastore.databases.export permission
// (checked 22/12/2026), so a managed export cannot be started from here. This dump is complete and restorable with
// `node scripts/cleanup-colleges-and-collections.mjs --restore=<dir> ...`. The project also has point-in-time recovery on
// (7 days). A managed export is still recommended as a second copy (command in docs/college-cleanup-plan.md).
//
// Output: <dir>/firestore/<scope>.ndjson (one document per line: {path, data, createTime, updateTime} or {path, ghost:true}),
//         <dir>/auth-users.ndjson, <dir>/MANIFEST.json (files, line counts, sha256), <dir>/VERIFICATION.json (status OK | NEEDS_REVIEW | FAILED).
import { createWriteStream, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { init, parseArgs } from "./lib/scriptKit.mjs";
import { encode } from "./lib/dumpCodec.mjs";

const { db, auth } = init();
const { opt } = parseArgs();
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "backups");
setInterval(() => {}, 1 << 30);
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);

const pLimit = (n) => { let active = 0; const q = []; const next = () => { if (active >= n || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); }; return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); }); };
const limit = pLimit(24);
async function safe(fn, what) {
  for (let i = 1; ; i++) {
    try { return await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 120_000))]); }
    catch (e) { if (i >= 5) throw new Error(`${what}: ${e.message}`); log(`retry ${i} ${what}: ${e.message}`); await new Promise((r) => setTimeout(r, 1000 * i)); }
  }
}
const sha256File = (file) => new Promise((res, rej) => { const h = createHash("sha256"); createReadStream(file).on("data", (d) => h.update(d)).on("end", () => res(h.digest("hex"))).on("error", rej); });
const lastCollection = (path) => path.split("/").slice(-2, -1)[0];
const scopeOf = (path) => { const p = path.split("/"); return p[0] === "colleges" && p[1] ? `college-${p[1]}` : `global-${p[0]}`; };

async function verifyDir(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, "MANIFEST.json"), "utf8"));
  const problems = []; const notes = [];
  // 1. every file: hash matches, every line parses, line count matches
  const perId = {}; let existing = 0; let ghosts = 0;
  for (const f of manifest.files) {
    const file = join(dir, f.name);
    if (!existsSync(file)) { problems.push(`missing file ${f.name}`); continue; }
    if ((await sha256File(file)) !== f.sha256) problems.push(`hash changed ${f.name}`);
    let n = 0;
    for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
      if (!line) continue;
      try { const r = JSON.parse(line); n++; if (f.name.startsWith("firestore/")) { if (r.ghost) ghosts++; else { existing++; const id = lastCollection(r.path); perId[id] = (perId[id] ?? 0) + 1; } } }
      catch { problems.push(`bad line in ${f.name}`); break; }
    }
    if (n !== f.lines) problems.push(`line count ${f.name}: file ${n}, manifest ${f.lines}`);
  }
  // 2. live comparison per collection id (collection-group count). Production keeps running, so small drift is expected.
  const drift = []; let liveTotal = 0;
  for (const [id, n] of Object.entries(perId)) {
    const live = (await safe(() => db.collectionGroup(id).count().get(), `count ${id}`)).data().count; liveTotal += live;
    if (live !== n) drift.push({ collection: id, backup: n, live, diff: live - n });
  }
  const bigDrift = drift.filter((d) => Math.abs(d.diff) > Math.max(5, d.backup * 0.005));
  if (bigDrift.length) notes.push(`${bigDrift.length} collection(s) differ from live by more than 0.5%: ${bigDrift.map((d) => `${d.collection} ${d.backup}->${d.live}`).join(", ")}`);
  // 3. sample 300 stored documents against live (encoded form)
  const sample = []; const files = manifest.files.filter((f) => f.name.startsWith("firestore/"));
  for (const f of files) {
    const k = Math.max(1, Math.round((300 * f.lines) / Math.max(1, manifest.totals.firestoreLines)));
    const stride = Math.max(1, Math.floor(f.lines / k)); let i = 0;
    for await (const line of createInterface({ input: createReadStream(join(dir, f.name)), crlfDelay: Infinity })) { if (!line) continue; if (i++ % stride === 0 && sample.length < 400) { const r = JSON.parse(line); if (!r.ghost) sample.push(r); } }
  }
  let same = 0, differs = [], gone = 0;
  for (let i = 0; i < sample.length; i += 100) {
    const part = sample.slice(i, i + 100);
    const snaps = await safe(() => db.getAll(...part.map((r) => db.doc(r.path))), "sample");
    snaps.forEach((s, j) => { if (!s.exists) gone++; else if (JSON.stringify(encode(s.data())) === JSON.stringify(part[j].data)) same++; else differs.push(part[j].path); });
  }
  if (differs.length / Math.max(1, sample.length) > 0.03) notes.push(`${differs.length} of ${sample.length} sampled documents differ from live (changed since the backup)`);
  const status = problems.length ? "FAILED" : bigDrift.length || differs.length / Math.max(1, sample.length) > 0.03 ? "NEEDS_REVIEW" : "OK";
  const v = { verifiedAt: new Date().toISOString(), status, problems, notes, filesChecked: manifest.files.length, backupDocuments: existing, backupGhostParents: ghosts, liveDocumentsSameCollections: liveTotal, driftedCollections: drift, sample: { checked: sample.length, identical: same, changedSince: differs.length, deletedSince: gone, changedPaths: differs.slice(0, 20) }, authUsers: manifest.totals.authUsers, liveAuthUsers: null };
  let liveAuth = 0; { let t; do { const r = await auth.listUsers(1000, t); liveAuth += r.users.length; t = r.pageToken; } while (t); } v.liveAuthUsers = liveAuth;
  if (liveAuth !== manifest.totals.authUsers) v.notes.push(`Auth accounts: backup ${manifest.totals.authUsers}, live ${liveAuth}`);
  writeFileSync(join(dir, "VERIFICATION.json"), JSON.stringify(v, null, 2));
  return v;
}

const verifyOnly = opt("verify");
if (verifyOnly) { const v = await verifyDir(verifyOnly); console.log(JSON.stringify(v, null, 2)); process.exit(v.status === "FAILED" ? 1 : 0); }

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = join(root, `full-${stamp}`);
mkdirSync(join(dir, "firestore"), { recursive: true });
const sinks = new Map(); const lines = {};
function sink(scope) { let s = sinks.get(scope); if (!s) { s = createWriteStream(join(dir, "firestore", `${scope}.ndjson`)); sinks.set(scope, s); lines[scope] = 0; } return s; }
const write = (path, obj) => { const scope = scopeOf(path); sink(scope).write(JSON.stringify(obj) + "\n"); lines[scope]++; };
let docs = 0, ghosts = 0; const startedAt = Date.now();

async function walkCollection(colRef) {
  const refs = await safe(() => colRef.listDocuments(), colRef.path); // includes documents that only exist as parents
  const snap = await safe(() => colRef.get(), colRef.path);
  const have = new Set();
  for (const d of snap.docs) {
    have.add(d.ref.path);
    write(d.ref.path, { path: d.ref.path, data: encode(d.data()), createTime: d.createTime?.toDate().toISOString() ?? null, updateTime: d.updateTime?.toDate().toISOString() ?? null });
    docs++;
  }
  for (const r of refs) if (!have.has(r.path)) { write(r.path, { path: r.path, ghost: true }); ghosts++; }
  if (docs % 5000 < snap.size) log(`docs ${docs} ghosts ${ghosts} (${Math.round((Date.now() - startedAt) / 1000)}s)`);
  await Promise.all(refs.map(async (r) => { const subs = await limit(() => safe(() => r.listCollections(), r.path)); for (const s of subs) await walkCollection(s); }));
}

log("Backup started; project", process.env.FIREBASE_ADMIN_PROJECT_ID);
const tops = await db.listCollections();
for (const c of tops) { log("collection", c.id); await walkCollection(c); }
log(`Firestore walk done: ${docs} documents, ${ghosts} parent-only documents`);

// Auth: every account with its password hash and salt (needed to restore a login with its own password)
const authFile = join(dir, "auth-users.ndjson"); const aw = createWriteStream(authFile); let authUsers = 0;
{ let t; do { const r = await auth.listUsers(1000, t); for (const u of r.users) { aw.write(JSON.stringify(u.toJSON()) + "\n"); authUsers++; } t = r.pageToken; } while (t); }
await new Promise((res) => aw.end(res));
for (const s of sinks.values()) await new Promise((res) => s.end(res));

const files = [];
for (const name of readdirSync(join(dir, "firestore")).sort()) { const rel = `firestore/${name}`; files.push({ name: rel, lines: lines[name.replace(/\.ndjson$/, "")], sha256: await sha256File(join(dir, rel)) }); }
files.push({ name: "auth-users.ndjson", lines: authUsers, sha256: await sha256File(authFile) });
const manifest = { createdAt: new Date().toISOString(), project: process.env.FIREBASE_ADMIN_PROJECT_ID, tool: "scripts/backup-live-firestore.mjs", encoding: "scripts/lib/dumpCodec.mjs", totals: { firestoreDocuments: docs, firestoreParentOnly: ghosts, firestoreLines: docs + ghosts, authUsers }, files };
writeFileSync(join(dir, "MANIFEST.json"), JSON.stringify(manifest, null, 2));
log("Files written; verifying ...");
const v = await verifyDir(dir);
console.log(JSON.stringify({ dir, totals: manifest.totals, verification: { status: v.status, problems: v.problems, notes: v.notes, sample: v.sample } }, null, 2));
process.exit(v.status === "FAILED" ? 1 : 0);
