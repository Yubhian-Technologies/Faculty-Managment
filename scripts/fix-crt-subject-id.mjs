// CRT periods were saved with the subject id "__crt__". Firestore reserves ids of the form `__x__`, so every lookup of a
// subject by that id (the timetable editor, Teaching Load, the student home ...) failed with INVALID_ARGUMENT and the
// request returned 500. New CRT periods now use the valid id "crt-overlay" (src/lib/crt/server.ts); this script moves the
// ones saved earlier:
//
//   colleges/{c}/teachingAssignments  (crt == true, subjectId "__crt__")  -> subjectId "crt-overlay"
//   colleges/{c}/timetableSlots       (kind  == "CRT", subjectId "__crt__") -> subjectId "crt-overlay"
//   colleges/{c}/crtAttendance        (subjectId "__crt__")                -> subjectId "crt-overlay"
//
// It changes ONLY the `subjectId` field of those documents. Nothing is deleted or created; no attendance mark, timetable
// cell, faculty, student or teaching load changes. DRY RUN by default (counts only). --apply first saves every document
// it will touch (before values) to backups/, then writes. Idempotent: a second run finds nothing left.
//
//   node --env-file=.env.local scripts/fix-crt-subject-id.mjs
//   node --env-file=.env.local scripts/fix-crt-subject-id.mjs --college=c3a1195c049c44ca9945
//   node --env-file=.env.local scripts/fix-crt-subject-id.mjs --apply
//
// To undo: restore `subjectId` from the backup file (every touched document id and its old value are listed).

import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const OLD = "__crt__";
const NEW = "crt-overlay";
const { db } = init();
const { apply, opt } = parseArgs();
const only = opt("college");
banner(apply);

const targets = [
  { name: "teachingAssignments", query: (c) => c.collection("teachingAssignments").where("subjectId", "==", OLD).where("crt", "==", true) },
  { name: "timetableSlots", query: (c) => c.collection("timetableSlots").where("subjectId", "==", OLD).where("kind", "==", "CRT") },
  { name: "crtAttendance", query: (c) => c.collection("crtAttendance").where("subjectId", "==", OLD) },
];

const colleges = (await db.collection("colleges").get()).docs.filter((d) => !only || d.id === only);
const found = []; // { path, ref, before }
for (const c of colleges) {
  const counts = {};
  for (const t of targets) {
    const snap = await t.query(c.ref).get();
    counts[t.name] = snap.size;
    for (const d of snap.docs) found.push({ path: d.ref.path, ref: d.ref, before: d.get("subjectId") });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total > 0) console.log(`${c.get("name") ?? c.id} (${c.id}):`, counts);
}
console.log(`\n${found.length} document(s) hold "${OLD}".`);

if (!apply) {
  console.log(found.length ? 'Nothing was written. Re-run with --apply to change them to "' + NEW + '".' : "Nothing to do.");
} else if (found.length) {
  const file = writeBackup("fix-crt-subject-id", found.map((f) => ({ path: f.path, subjectId: f.before })));
  console.log(`Backup saved: ${file}`);
  for (let i = 0; i < found.length; i += 400) {
    const batch = db.batch();
    for (const f of found.slice(i, i + 400)) batch.update(f.ref, { subjectId: NEW });
    await batch.commit();
  }
  console.log(`Changed ${found.length} document(s) to "${NEW}".`);
}
