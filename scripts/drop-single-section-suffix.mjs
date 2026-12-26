// VWU and VIT: a department with ONE section in a year needs no letter ("ME-A" -> "ME"), with every stored copy.
//
//   node scripts/drop-single-section-suffix.mjs           dry run (reads only)
//   node scripts/drop-single-section-suffix.mjs --apply   writes; run it on a holiday or Sunday
//
// A backup of every old value is written first, outside the repository. History (audit logs, notifications, receipts,
// semester archives, WhatsApp runs) is left as it was.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import nextEnv from "@next/env";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const APPLY = process.argv.includes("--apply");
const COLLEGES = ["VISHNU WOMEN'S UNIVERSITY", "VISHNU INSTITUTE OF TECHNOLOGY"];
const COPY_FIELDS = new Set(["section", "sectionName", "sectionNames", "secondarySection", "detainedFromSection"]);
const HISTORY = /audit|notification|receipt|archive|whatsapp|admissionNumber/i;

nextEnv.loadEnvConfig(process.cwd());
initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
    clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, "\n"),
  }),
});
const db = getFirestore();
const plain = (v) => v !== null && typeof v === "object" && v.constructor === Object;
const groupKey = (x) => [x.department, x.courseId, x.year, x.secondaryDepartments?.[0] ?? ""].join("|");
const changes = [];
const newKeys = [];

for (const collegeName of COLLEGES) {
  const found = (await db.collection("colleges").where("name", "==", collegeName).get()).docs;
  if (found.length !== 1) throw new Error(`Expected one college named ${collegeName}. Nothing was written.`);
  const college = found[0].ref;

  const sections = (await college.collection("sections").get()).docs;
  const size = new Map();
  for (const s of sections) size.set(groupKey(s.data()), (size.get(groupKey(s.data())) ?? 0) + 1);
  const targets = sections.filter((s) => size.get(groupKey(s.data())) === 1 && /-A$/.test(s.get("name") ?? ""));
  const targetIds = new Set(targets.map((s) => s.id));
  const names = new Map(targets.map((s) => [s.get("name"), s.get("name").slice(0, -2)]));

  console.log(`\n===== ${collegeName}: ${targets.length} sections`);
  for (const s of [...targets].sort((a, b) => a.get("name").localeCompare(b.get("name")) || a.get("year") - b.get("year"))) {
    console.log(`  ${s.get("name")} -> ${names.get(s.get("name"))} (year ${s.get("year")})`);
  }
  // The same old name on a section that is NOT being renamed would make a name-only copy ambiguous.
  const shared = sections.filter((s) => names.has(s.get("name")) && !targetIds.has(s.id));
  if (shared.length) throw new Error(`Also used by a section that stays: ${shared.map((s) => s.get("name")).join(", ")}. Nothing was written.`);

  // "ME-A", or the shared-year form that leads with another code ("BSM-ME-A").
  const renamed = (v) => {
    if (typeof v !== "string") return null;
    for (const [from, to] of names) if (v === from || v.endsWith(`-${from}`)) return v.slice(0, -from.length) + to;
    return null;
  };

  const nameById = new Map(sections.map((s) => [s.id, s.get("name")]));
  const counts = {};
  const left = {};
  const tally = (into, key) => (into[key] = (into[key] ?? 0) + 1);
  let read = 0;

  for (const col of await college.listCollections()) {
    let last = null;
    for (;;) {
      let q = col.orderBy("__name__").limit(1000);
      if (last) q = q.startAfter(last);
      const snap = await q.get();
      for (const doc of snap.docs) {
        read++;
        const labels = new Set();
        const walk = (value, key, where, owner) => {
          if (typeof value === "string") {
            const next = renamed(value);
            if (!next) return value;
            const copy = COPY_FIELDS.has(key) || (col.id === "sections" && where === "name" && targetIds.has(doc.id));
            // A copy pointing at a section ALREADY named without the letter ("BSC-CE-A" on first-year "CE") is stale: fix it too.
            const ownerName = nameById.get(owner.sectionId);
            const stale = ownerName && (next === ownerName || next.endsWith(`-${ownerName}`));
            const otherSection = col.id !== "sections" && owner.sectionId && !targetIds.has(owner.sectionId) && !stale;
            if (HISTORY.test(col.id) || !copy || otherSection) {
              tally(left, `${col.id}.${where}${HISTORY.test(col.id) ? " (history)" : otherSection ? " (another section)" : " (REVIEW)"}`);
              return value;
            }
            labels.add(`${col.id}.${where}`);
            return next;
          }
          if (Array.isArray(value)) return value.map((x) => walk(x, key, `${where}[]`, plain(x) ? x : owner));
          if (plain(value)) {
            return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, walk(x, k, where ? `${where}.${k}` : k, value)]));
          }
          return value;
        };

        const data = doc.data();
        if ([...names.keys()].some((n) => doc.id.includes(n))) tally(left, `${col.id}.(document id) (REVIEW)`);
        const patch = {};
        const before = {};
        for (const [field, value] of Object.entries(data)) {
          const had = labels.size;
          const hitsBefore = JSON.stringify(value);
          const next = walk(value, field, field, data);
          if (labels.size > had || JSON.stringify(next) !== hitsBefore) {
            patch[field] = next;
            before[field] = value;
          }
        }
        if (labels.size) {
          for (const l of labels) tally(counts, l);
          changes.push({ ref: doc.ref, version: doc.updateTime, patch, before });
        }
      }
      if (snap.size < 1000) break;
      last = snap.docs[snap.docs.length - 1];
    }
  }

  for (const s of targets) {
    const x = s.data();
    const raw = [x.department, x.courseId ?? "", String(Number(x.year)), names.get(x.name), x.secondaryDepartments?.[0] ?? ""].map((p) => String(p).trim().toLowerCase()).join("|");
    newKeys.push({ ref: college.collection("sectionKeys").doc(createHash("sha256").update(raw).digest("hex").slice(0, 40)), sectionId: s.id });
  }
  console.log(`\nDocuments read: ${read}\nTo change (documents per field):`);
  console.table(counts);
  console.log("Left as they are:");
  console.table(left);
}

console.log(`\n${APPLY ? "APPLY" : "DRY RUN (nothing is written)"}: ${changes.length} documents`);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.resolve(process.cwd(), "..", "db-backups");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `single-section-suffix-${APPLY ? "backup" : "dryrun"}-${stamp}.json`);
fs.writeFileSync(outFile, JSON.stringify(changes.map((c) => ({ path: c.ref.path, before: c.before, after: c.patch })), null, 1));
console.log(`${APPLY ? "Backup" : "Full list"}: ${outFile}`);

if (!APPLY) process.exit(0);

// Sections go last: until every copy is written they keep the old name, so a stopped run can simply be run again.
changes.sort((a, b) => (a.ref.parent.id === "sections") - (b.ref.parent.id === "sections"));
for (let i = 0; i < changes.length; i += 200) {
  const batch = db.batch();
  for (const c of changes.slice(i, i + 200)) batch.update(c.ref, c.patch, { lastUpdateTime: c.version });
  await batch.commit();
  console.log(`written ${Math.min(i + 200, changes.length)} of ${changes.length}`);
}
for (const k of newKeys) await k.ref.set({ sectionId: k.sectionId, updatedAt: new Date() });
console.log("Done.");
process.exit(0);
