// READ-ONLY audit for the name-case standard (UPPERCASE names, titles MR. / DR. / MRS. / MS., display "MR.NAME").
// It never writes to Firestore. It reads every college and reports, per collection, what a standardisation would change:
//   node scripts/audit-name-case.mjs                 summary per college + samples, full list in backups/name-case-audit-<time>.json
//   node scripts/audit-name-case.mjs --college=<id>  one college
// Records read: facultyMembers (legalName, honorific, displayName, displaySurname), users (name - the login's mirrored copy),
// students (name), supportingStaff (legalName), candidates (name). Historical copies (attendance, timetable, leave,
// teaching assignments ...) are only COUNTED by sampling the field names, never listed or changed.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { db } = init();
const { opt } = parseArgs();
const only = opt("college");
console.log("MODE: READ ONLY (this script has no --apply)\n");

// The one standard form of each title; anything else a person typed maps onto these.
const TITLE_MAP = { MR: "MR.", MRS: "MRS.", MS: "MS.", MISS: "MS.", DR: "DR." };
// Only MR / MRS / MS / MISS / DR, and only when written with a dot ("Mr. X", "Dr.X"): SRI / SHRI / SMT / PROF are often a real given name or initials ("SRI PAVAN"), so they are left as they are.
const LEADING_TITLE = /^\s*(mrs|mr|ms|miss|dr)\s*\.\s*(?=\S)/i;
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const caseOf = (s) => (s === s.toUpperCase() ? (s === s.toLowerCase() ? "none" : "UPPER") : s === s.toLowerCase() ? "lower" : "Mixed");
const stdTitle = (raw) => { const k = String(raw ?? "").replace(/[.\s]+/g, "").toUpperCase(); return k ? (TITLE_MAP[k] ?? `${k}.`) : ""; };

/** { title (standard form or ""), name (upper case, title removed) } for a stored name. */
function split(raw) {
  const s = squash(raw);
  const m = LEADING_TITLE.exec(s);
  return m ? { title: stdTitle(m[1]), name: squash(s.slice(m[0].length)).toUpperCase() } : { title: "", name: s.toUpperCase() };
}

const report = {};      // college -> collection -> { total, changes, byKind }
const changes = [];     // every change, with ids
const summarise = (college, coll, total) => (report[college] ??= {})[coll] = { total, upperAlready: 0, toUppercase: 0, titleEmbedded: 0, blank: 0, titleCounts: {}, caseCounts: { UPPER: 0, lower: 0, Mixed: 0, none: 0 } };
const note = (college, coll, id, field, oldV, newV, extra = {}) => changes.push({ college, collection: coll, id, field, old: oldV, new: newV, ...extra });

const colleges = (await db.collection("colleges").get()).docs.filter((d) => !only || d.id === only);
for (const c of colleges) {
  const cname = c.get("name") || c.id;
  const label = `${cname} (${c.id})`;
  const col = (n) => c.ref.collection(n);

  // --- faculty -------------------------------------------------------------
  const fac = await col("facultyMembers").get();
  const fs = summarise(label, "facultyMembers", fac.size);
  const facByUid = new Map();
  for (const d of fac.docs) {
    const x = d.data();
    if (x.userUid) facByUid.set(x.userUid, { id: d.id, ...x });
    const raw = squash(x.legalName);
    if (!raw) { fs.blank++; continue; }
    fs.caseCounts[caseOf(raw)]++;
    const { title, name } = split(raw);
    const honorific = stdTitle(x.honorific);
    if (honorific) fs.titleCounts[`honorific ${x.honorific}`] = (fs.titleCounts[`honorific ${x.honorific}`] ?? 0) + 1;
    if (title) { fs.titleEmbedded++; }
    const newTitle = honorific || title;               // the dedicated title field wins; an embedded one fills it when blank
    if (name === raw && (!title)) { fs.upperAlready++; } else { fs.toUppercase += name !== raw ? 1 : 0; }
    if (name !== raw) note(label, "facultyMembers", d.id, "legalName", raw, name, { employeeId: x.employeeId, department: x.department });
    if (newTitle && newTitle !== x.honorific) note(label, "facultyMembers", d.id, "honorific", x.honorific ?? "", newTitle, { employeeId: x.employeeId });
    for (const f of ["displayName", "displaySurname"]) if (x[f] && String(x[f]) !== String(x[f]).toUpperCase()) note(label, "facultyMembers", d.id, f, x[f], String(x[f]).toUpperCase());
  }

  // --- logins (the mirrored copy of the name) -------------------------------
  const users = await col("users").get();
  const us = summarise(label, "users", users.size);
  for (const d of users.docs) {
    const x = d.data();
    const raw = squash(x.name);
    if (!raw) { us.blank++; continue; }
    us.caseCounts[caseOf(raw)]++;
    const f = facByUid.get(d.id);
    let want;
    if (f && squash(f.legalName)) {                      // a faculty login mirrors "TITLE.NAME" built from its record
      const { title, name } = split(f.legalName);
      const t = stdTitle(f.honorific) || title;
      want = t ? `${t}${name}` : name;
    } else {
      const { title, name } = split(raw);
      want = title ? `${title}${name}` : name;
    }
    if (want === raw) us.upperAlready++; else { us.toUppercase++; note(label, "users", d.id, "name", raw, want, { role: x.role, linkedFaculty: f?.id ?? null }); }
  }

  // --- students, supporting staff, candidates -------------------------------
  for (const [coll, field] of [["students", "name"], ["supportingStaff", "legalName"], ["candidates", "name"]]) {
    const snap = await col(coll).get();
    const s = summarise(label, coll, snap.size);
    for (const d of snap.docs) {
      const x = d.data();
      const raw = squash(x[field]);
      if (!raw) { s.blank++; continue; }
      s.caseCounts[caseOf(raw)]++;
      const { title, name } = split(raw);
      if (title) s.titleEmbedded++;
      const want = title ? `${title}${name}` : name;
      if (want === raw) s.upperAlready++; else { s.toUppercase++; note(label, coll, d.id, field, raw, want, { rollNumber: x.rollNumber, employeeId: x.employeeId }); }
    }
  }

  // --- historical copies: field names only, sampled, never changed -----------
  const copies = {};
  for (const [coll, field] of [["teachingAssignments", "facultyName"], ["timetableSlots", "facultyName"], ["leaveRequests", "employeeName"], ["attendanceRecords", "name"]]) {
    const snap = await col(coll).limit(300).get();
    let mixed = 0, n = 0;
    for (const d of snap.docs) { const v = squash(d.get(field)); if (!v) continue; n++; if (v !== v.toUpperCase()) mixed++; }
    copies[coll] = `${mixed} of ${n} sampled not upper case (left alone)`;
  }
  (report[label].__historicalCopies = copies);
}

// ---- output ----------------------------------------------------------------
for (const [college, colls] of Object.entries(report)) {
  console.log(`\n=== ${college}`);
  for (const [coll, r] of Object.entries(colls)) {
    if (coll === "__historicalCopies") { console.log("  historical copies (not changed):", JSON.stringify(r)); continue; }
    console.log(`  ${coll.padEnd(16)} total ${String(r.total).padStart(5)} | already standard ${String(r.upperAlready).padStart(5)} | would change ${String(r.toUppercase).padStart(5)} | title inside name ${String(r.titleEmbedded).padStart(4)} | blank ${r.blank} | now: ${JSON.stringify(r.caseCounts)}`);
    if (Object.keys(r.titleCounts).length) console.log("     honorific values:", JSON.stringify(r.titleCounts));
  }
}
console.log("\nSamples (first 6 per college + collection):");
const seen = {};
for (const ch of changes) {
  const k = `${ch.college}|${ch.collection}|${ch.field}`;
  seen[k] = (seen[k] ?? 0) + 1;
  if (seen[k] <= 6) console.log(`  ${ch.college.split(" (")[0]} ${ch.collection}/${ch.id} ${ch.field}: "${ch.old}" -> "${ch.new}"`);
}
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "backups");
mkdirSync(dir, { recursive: true });
const file = join(dir, `name-case-audit-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), summary: report, changes }, null, 2));
console.log(`\nFull list (${changes.length} field changes, with document ids, old and new values): ${file}`);
console.log("Nothing was written to the database.");
