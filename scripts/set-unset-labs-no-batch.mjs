// Lab batch settings now have TWO states only: Batch-wise (batchWise: true) and No batch (batchWise: false).
// A lab with no settings document used to be a third state ("as scheduled": follow the batch label on its timetable
// periods); the app now reads "no document" as No batch, so nothing has to be written for it to behave that way.
//
// This script writes the same answer down for every existing unset lab, so the saved data matches what the page shows:
//   colleges/{c}/sectionLabBatchSettings/{sectionId}_{subjectId} = { batchWise: false, batchByFaculty: {}, ... }
//
// What it NEVER does:
//   - touch a document that already exists (it uses create(), which fails on an existing id): every Batch-wise lab, every
//     explicit No batch, every batchByFaculty / batchByPeriod / batchByPeriodFaculty stays exactly as it is;
//   - touch attendance, timetable slots, students, teaching assignments or anything else.
// A "lab" = a PRACTICAL subject with a current (not isPast) teaching assignment in a section - the same rule as
// labsOfSection() in src/lib/students/sectionLabsServer.ts.
//
// DRY RUN by default (prints counts, writes nothing). --apply writes and first saves the list of ids it will create to
// backups/ (to undo: delete exactly those documents). Idempotent. Options: --college=<text in id or name>.
//
//   node scripts/set-unset-labs-no-batch.mjs
//   node scripts/set-unset-labs-no-batch.mjs --college=vishnu
//   node scripts/set-unset-labs-no-batch.mjs --apply

import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply, opt } = parseArgs();
const only = (opt("college") ?? "").toLowerCase();
banner(apply);

const SETTINGS = "sectionLabBatchSettings";
const settingId = (sectionId, subjectId) => `${sectionId}_${subjectId}`;

const colleges = (await db.collection("colleges").get()).docs.filter(
  (d) => !only || d.id.toLowerCase().includes(only) || String(d.get("name") ?? "").toLowerCase().includes(only),
);

const toCreate = []; // { collegeId, sectionId, subjectId, id }
let grand = { labs: 0, unset: 0, unsetWithSlotLabels: 0, batchWise: 0, noBatch: 0, batchWiseNoFaculty: 0 };

for (const c of colleges) {
  const col = c.ref;
  const [subjSnap, taSnap, setSnap, slotSnap] = await Promise.all([
    col.collection("subjects").select("type", "name").get(),
    col.collection("teachingAssignments").select("sectionId", "subjectId", "isPast").get(),
    col.collection(SETTINGS).get(),
    col.collection("timetableSlots").select("sectionId", "subjectId", "labBatch").get(),
  ]);
  const practical = new Map(subjSnap.docs.filter((s) => s.get("type") === "PRACTICAL").map((s) => [s.id, s.get("name") ?? ""]));
  const labs = new Map(); // `${sectionId}_${subjectId}` -> { sectionId, subjectId }
  for (const a of taSnap.docs) {
    const sectionId = a.get("sectionId"), subjectId = a.get("subjectId");
    if (a.get("isPast") || !sectionId || !subjectId || !practical.has(subjectId)) continue;
    labs.set(settingId(sectionId, subjectId), { sectionId, subjectId });
  }
  const settings = new Map(setSnap.docs.map((d) => [d.id, d.data()]));
  const labelled = new Set(slotSnap.docs.filter((s) => String(s.get("labBatch") ?? "").trim()).map((s) => settingId(s.get("sectionId"), s.get("subjectId"))));

  const stat = { labs: labs.size, unset: 0, unsetWithSlotLabels: 0, batchWise: 0, noBatch: 0, batchWiseNoFaculty: 0 };
  const examples = [];
  for (const [id, lab] of labs) {
    const s = settings.get(id);
    if (!s) {
      stat.unset++;
      if (labelled.has(id)) { stat.unsetWithSlotLabels++; if (examples.length < 5) examples.push(`${practical.get(lab.subjectId)} (${lab.sectionId})`); }
      toCreate.push({ collegeId: c.id, sectionId: lab.sectionId, subjectId: lab.subjectId, id });
    } else if (s.batchWise === false) stat.noBatch++;
    else {
      stat.batchWise++;
      if (!s.batchByFaculty || Object.keys(s.batchByFaculty).length === 0) stat.batchWiseNoFaculty++;
    }
  }
  console.log(`\n${c.id} (${c.get("name") ?? "?"})`);
  console.log(`  labs in sections: ${stat.labs}`);
  console.log(`  already Batch-wise: ${stat.batchWise}  (of which no faculty batch saved - set by Labs in the Same Period only: ${stat.batchWiseNoFaculty})`);
  console.log(`  already No batch:   ${stat.noBatch}`);
  console.log(`  UNSET (to become No batch): ${stat.unset}`);
  console.log(`    ...of which their timetable periods carry a batch label (behaviour changes: whole section instead of the label's batch): ${stat.unsetWithSlotLabels}`);
  if (examples.length) console.log(`    e.g. ${examples.join("; ")}`);
  for (const k of Object.keys(grand)) grand[k] += stat[k];
}

console.log(`\nTOTAL: labs ${grand.labs} | Batch-wise ${grand.batchWise} | No batch ${grand.noBatch} | unset -> No batch ${grand.unset} (with timetable batch labels: ${grand.unsetWithSlotLabels})`);

if (!apply) {
  console.log("\nDry run only - nothing was written. Re-run with --apply to create the No batch documents.");
  process.exit(0);
}
if (toCreate.length === 0) { console.log("\nNothing to do."); process.exit(0); }

const file = writeBackup("set-unset-labs-no-batch-created-ids", { note: "These documents were CREATED by the script (none existed). Undo = delete exactly these.", created: toCreate });
console.log(`\nSaved the list of ids to create: ${file}`);

let created = 0, skipped = 0;
for (let i = 0; i < toCreate.length; i += 200) {
  await Promise.all(toCreate.slice(i, i + 200).map(async (t) => {
    try {
      await db.collection("colleges").doc(t.collegeId).collection(SETTINGS).doc(t.id).create({
        collegeId: t.collegeId, sectionId: t.sectionId, subjectId: t.subjectId,
        batchWise: false, batchByFaculty: {},
        updatedBy: "migration:no-batch-default", updatedAt: new Date(),
      });
      created++;
    } catch (e) {
      if (e?.code === 6 || /ALREADY_EXISTS/.test(String(e?.message))) skipped++; // appeared meanwhile - left exactly as it is
      else throw e;
    }
  }));
}
console.log(`Created ${created} No batch settings; ${skipped} already existed meanwhile and were left alone.`);
