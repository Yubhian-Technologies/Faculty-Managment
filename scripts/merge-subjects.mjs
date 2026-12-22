/**
 * Merges duplicate master subjects into ONE kept subject without losing or breaking anything.
 * Every record that points at a duplicate's id is re-pointed at the kept subject; the duplicate is NOT deleted -
 * it is renamed "<code>__MERGED_<id>", set inactive and stamped `mergedInto`, so the code/name clash clears,
 * nothing is lost, and the merge can be undone from the backup.
 *
 * DRY RUN by default (prints every collection / count / collision, writes nothing). --apply writes, but only when
 * the dry run found no COLLISIONS and no UNHANDLED references (override: --allow-unhandled). Before any write it saves a
 * JSON backup of every document it will change or remove (backups/, git-ignored). Idempotent: run again = nothing left.
 *
 * What is re-pointed:
 *   - every top-level `subjectId` / `subjectIds` in every collection of the college (+ snapshot `subjectName` /
 *     `subjectCode` / `shortCode` when the doc carries them);
 *   - subjectSemesterAssignments, whose DOC ID embeds the subject id: re-created under `${keep}_...`;
 *     an assignment the kept subject already has (same department + semester) wins, the duplicate's copy goes in the backup;
 *   - nested ids inside timetableDrafts / classAdjustments / facultyAssignmentRequests / examMarksCategories /
 *     examConfigurations / studentAttendanceTally (exact-string replace; tally counts are ADDED together);
 *   - semesterArchives are frozen history and are left alone (counted only).
 * COLLISION = two teaching assignments that would become identical (same section, faculty, semester, lab batch, part).
 * UNHANDLED = a doc whose id starts with a duplicate's id in a collection this script does not know how to move.
 *
 * Usage:
 *   node scripts/merge-subjects.mjs --college=<id> --group=<keepId>:<dupId>,<dupId> [--group=...]   (dry run)
 *   ... --apply
 */
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { apply, opt, flag } = parseArgs();
const argv = process.argv.slice(2);
const { db } = init();
banner(apply);

const collegeId = opt("college");
const groupSpecs = argv.filter((a) => a.startsWith("--group=")).map((a) => a.slice(8));
if (!collegeId || !groupSpecs.length) { console.error("Need --college=<id> and at least one --group=<keepId>:<dupId>,<dupId>"); process.exit(1); }
const groups = groupSpecs.map((g) => { const [keep, rest] = g.split(":"); return { keep, dups: (rest ?? "").split(",").filter(Boolean) }; });

const college = db.collection("colleges").doc(collegeId);
const NESTED = ["timetableDrafts", "classAdjustments", "facultyAssignmentRequests", "examMarksCategories", "examConfigurations", "studentAttendanceTally"];
const FROZEN = ["semesterArchives"];
const ID_KEYED_OK = new Set(["subjectSemesterAssignments"]); // doc id embeds the subject id and is handled
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

// Replaces every exact duplicate id with the kept id; inside a nested object that carried a duplicate's
// `subjectId`, its copied subjectName / subjectCode / shortCode (when present) become the kept subject's.
// assignMap: a redundant teaching assignment id -> the one that survives it (filled below). Its random id can sit
// inside other ids (timetable slot / draft slot ids), so it is replaced as a substring too.
const assignMap = new Map();
const deepReplace = (v, map, snap = {}) => {
  if (typeof v === "string") {
    if (map.has(v)) return map.get(v);
    for (const [loser, survivor] of assignMap) if (v.includes(loser)) return v.split(loser).join(survivor);
    return v;
  }
  if (Array.isArray(v)) return dedupe(v.map((x) => deepReplace(x, map, snap)));
  if (v && typeof v === "object" && !v.toDate && !v._path && v.constructor === Object) {
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepReplace(x, map, snap)]));
    if (typeof v.subjectId === "string" && map.has(v.subjectId)) for (const [k, x] of Object.entries(snap)) if (k in out) out[k] = x;
    return out;
  }
  return v;
};
const dedupe = (arr) => { const seen = new Set(); return arr.filter((x) => { const k = typeof x === "object" ? JSON.stringify(x) : x; if (seen.has(k)) return false; seen.add(k); return true; }); };
const hasId = (obj, ids) => { const s = JSON.stringify(obj); return ids.some((i) => s.includes(i)); };

const plan = { writes: [], deletes: [], backups: {}, notes: [], collisions: [], unhandled: [], created: [], fieldDiffs: [] };
const backup = (ref, data) => { plan.backups[ref.path] = data; };
const collections = (await college.listCollections()).map((c) => c.id);
const plannedSlotIds = new Set();
plan.resolved = [];

// ---- collisions: teaching assignments that would become identical once their subjects are one --------------------
// Two assignments of the same faculty in the same section / semester / batch / part. When the extra one carries no
// attendance, marks or teaching hours it is folded into the survivor: its timetable slots are dropped when the survivor
// already holds the same period (the usual twin), else moved onto the survivor; the extra assignment is removed (backup kept).
{
  const subjMap = new Map(groups.flatMap((g) => g.dups.map((d) => [d, g.keep])));
  const keepIds = new Set(groups.map((g) => g.keep));
  const rows = [];
  for (const part of chunk([...keepIds, ...subjMap.keys()], 30)) rows.push(...(await college.collection("teachingAssignments").where("subjectId", "in", part).get()).docs);
  const seen = new Map();
  for (const a of rows) {
    const x = a.data();
    const key = [x.sectionId, subjMap.get(x.subjectId) ?? x.subjectId, x.facultyId, x.timetableSemester ?? "", x.labBatch ?? "", x.part ?? "", x.isPast ? "past" : ""].join("|");
    seen.set(key, [...(seen.get(key) ?? []), a]);
  }
  const count = async (q) => (await q.count().get()).data().count;
  const label = (a) => `${a.id} (${a.get("subjectCode")} ${a.get("facultyName")} sec=${a.get("sectionId")} sem=${a.get("timetableSemester") ?? "-"})`;
  for (const [, list] of seen) {
    if (list.length < 2) continue;
    // the survivor: one already on a kept subject if there is one, else the lowest id
    const sorted = [...list].sort((p, q) => (subjMap.has(p.get("subjectId")) ? 1 : 0) - (subjMap.has(q.get("subjectId")) ? 1 : 0) || p.id.localeCompare(q.id));
    const [survivor, ...losers] = sorted;
    const why = [];
    for (const l of losers) {
      if (!subjMap.has(l.get("subjectId"))) why.push(`${l.id} is already on a kept subject`);
      if ((l.get("hoursPerWeek") ?? 0) > 0) why.push(`${l.id} has ${l.get("hoursPerWeek")} teaching hour(s)/week`);
      const [att, cea, mid] = await Promise.all(["studentAttendance", "ceaMarks", "midMarksSheets"].map((c) => count(college.collection(c).where("assignmentId", "==", l.id))));
      if (att) why.push(`${l.id} has ${att} attendance session(s)`);
      if (cea || mid) why.push(`${l.id} has CIE / Mid marks`);
      if ((await college.collection("internalExamMarks").doc(l.id).get()).exists) why.push(`${l.id} has an internal-marks sheet`);
    }
    if (why.length) { plan.collisions.push(`${list.map(label).join("  <->  ")}  -- cannot fold automatically: ${why.join("; ")}`); continue; }
    for (const l of losers) assignMap.set(l.id, survivor.id);
    plan.resolved.push(`${losers.map(label).join(", ")} folded into ${label(survivor)}`);
  }
  // Anything else filed under a folded assignment (other than its slots, handled below) would be stranded.
  if (assignMap.size) for (const col of collections) {
    if (col === "timetableSlots" || col === "teachingAssignments" || col === "subjects") continue;
    for (const part of chunk([...assignMap.keys()], 30)) {
      const n = await count(college.collection(col).where("assignmentId", "in", part));
      if (n) plan.unhandled.push(`${col}: ${n} doc(s) filed under a folded assignment id`);
    }
  }
}

for (const g of groups) {
  const all = [g.keep, ...g.dups];
  const subs = await Promise.all(all.map((id) => college.collection("subjects").doc(id).get()));
  const missing = subs.filter((s) => !s.exists).map((s) => s.id);
  if (missing.length) { console.error(`Group ${g.keep}: subject(s) not found: ${missing.join(", ")}`); process.exit(1); }
  const keep = subs[0].data();
  // Identity scope = the Course Catalog course (each department's Course doc points at one), plus regulation.
  const catalogOf = async (sd) => sd.catalogId ?? (await college.collection("courses").doc(sd.courseId).get()).get("catalogId") ?? sd.courseId;
  const keepCatalog = await catalogOf(keep);
  for (const s of subs.slice(1)) {
    const d = s.data();
    if ((d.regulation ?? "") !== (keep.regulation ?? "") || (await catalogOf(d)) !== keepCatalog) {
      console.error(`Group ${g.keep}: ${s.id} is another catalog course / regulation than the kept subject - refusing.`); process.exit(1);
    }
  }
  console.log(`\n=== KEEP ${g.keep}  "${keep.name}" [${keep.code}] ${keep.regulation}  <- merging ${g.dups.length} duplicate(s)`);
  // The kept subject's type / credits / hours win everywhere after the merge - say so when a duplicate differs.
  const FIELDS = ["type", "category", "credits", "lectureHours", "tutorialHours", "practicalHours", "hoursPerWeek", "isNonTeachingLoad"];
  for (const s of subs.slice(1)) {
    const d = s.data();
    const diffs = FIELDS.filter((f) => (d[f] ?? null) !== (keep[f] ?? null)).map((f) => `${f}: ${d[f] ?? "-"} -> ${keep[f] ?? "-"}`);
    if (diffs.length) plan.fieldDiffs.push(`${s.id} "${d.name}" [${d.code}] differs from the kept subject: ${diffs.join(", ")}`);
  }
  const idMap = new Map([...g.dups.map((d) => [d, g.keep]), ...assignMap]);
  const snap = { subjectName: keep.name, subjectCode: keep.code, ...(keep.shortCode ? { shortCode: keep.shortCode } : {}) };

  // ---- top-level subjectId / subjectIds in every collection --------------------------------------------------
  const touched = new Map(); // path -> { ref, data }
  const perCol = {};
  for (const col of collections) {
    if (FROZEN.includes(col) || col === "subjects") continue;
    const refs = [];
    for (const part of chunk(g.dups, 30)) {
      refs.push(...(await college.collection(col).where("subjectId", "in", part).get()).docs);
      refs.push(...(await college.collection(col).where("subjectIds", "array-contains-any", part).get()).docs);
    }
    for (const d of refs) touched.set(d.ref.path, d);
    if (refs.length) perCol[col] = new Set(refs.map((d) => d.id)).size;
  }
  console.log("  top-level references:", Object.keys(perCol).length ? perCol : "none");

  // ---- doc ids that embed a duplicate's id --------------------------------------------------------------------
  for (const col of collections) {
    if (col === "subjects" || FROZEN.includes(col)) continue;
    for (const dup of g.dups) {
      const q = await college.collection(col).where(FieldPath.documentId(), ">=", dup).where(FieldPath.documentId(), "<", dup + "").get();
      for (const d of q.docs) {
        if (ID_KEYED_OK.has(col)) { touched.set(d.ref.path, d); continue; }
        if (d.id.startsWith(dup)) plan.unhandled.push(`${col}/${d.id} (doc id embeds ${dup})`);
      }
    }
  }

  // ---- nested ids ---------------------------------------------------------------------------------------------
  for (const col of NESTED) {
    if (!collections.includes(col)) continue;
    const docs = (await college.collection(col).get()).docs;
    let n = 0;
    for (const d of docs) if (hasId(d.data(), [...g.dups, ...assignMap.keys()])) { touched.set(d.ref.path, d); n++; }
    if (n) console.log(`  nested references in ${col}: ${n}`);
  }
  for (const col of FROZEN) {
    if (!collections.includes(col)) continue;
    const n = (await college.collection(col).get()).docs.filter((d) => hasId(d.data(), g.dups)).length;
    if (n) console.log(`  ${col}: ${n} frozen doc(s) mention a duplicate - left untouched`);
  }

  // ---- build writes -------------------------------------------------------------------------------------------
  for (const d of touched.values()) {
    const col = d.ref.parent.id;
    const data = d.data();
    backup(d.ref, data);
    if (col === "teachingAssignments" && assignMap.has(d.id)) { plan.deletes.push(d.ref); continue; } // folded into its survivor
    if (col === "timetableSlots" && assignMap.has(data.assignmentId)) {
      // The slot's doc id contains its assignment id. If the survivor already holds that period, the twin goes
      // (the period stays covered); otherwise the slot moves to a doc id under the survivor.
      const newId = d.id.split(data.assignmentId).join(assignMap.get(data.assignmentId));
      const target = college.collection(col).doc(newId);
      if (plannedSlotIds.has(newId) || (await target.get()).exists) { plan.notes.push(`timetableSlots/${d.id}: twin of ${newId} - dropped (period stays covered; in backup)`); plan.deletes.push(d.ref); continue; }
      plannedSlotIds.add(newId);
      plan.writes.push({ ref: target, data: { ...deepReplace(data, idMap, snap), ...snap }, merge: false }); plan.deletes.push(d.ref); plan.created.push(target.path);
      continue;
    }
    if (col === "subjectKeys") { plan.deletes.push(d.ref); plan.notes.push(`subjectKeys/${d.id}: a duplicate's code/name lock - removed (backup kept); run backfill-subject-keys.mjs afterwards to lock the kept subject`); continue; }
    if (col === "subjectSemesterAssignments") {
      const dup = g.dups.find((x) => d.id.startsWith(x));
      const newId = dup ? g.keep + d.id.slice(dup.length) : d.id;
      const target = college.collection(col).doc(newId);
      if (newId !== d.id && (await target.get()).exists) { plan.notes.push(`subjectSemesterAssignments/${d.id}: kept subject already has ${newId} - duplicate's copy dropped (in backup)`); plan.deletes.push(d.ref); continue; }
      const moved = { ...deepReplace(data, idMap, snap), subjectId: g.keep, masterSubjectId: g.keep, ...snap };
      if (newId === d.id) plan.writes.push({ ref: d.ref, data: moved, merge: false });
      else { plan.writes.push({ ref: target, data: moved, merge: false }); plan.deletes.push(d.ref); plan.created.push(target.path); }
      continue;
    }
    if (col === "studentAttendanceTally") {
      const moved = deepReplace(data, idMap);
      // sections.{sec}.{date}.{subject}: two keys can now be the kept id - add their counts.
      for (const [sec, days] of Object.entries(data.sections ?? {})) for (const [day, subjects] of Object.entries(days)) {
        const sum = { h: 0, a: 0 }; let any = false;
        for (const [sid, v] of Object.entries(subjects)) if (sid === g.keep || idMap.has(sid)) { sum.h += v.h ?? 0; sum.a += v.a ?? 0; any = true; }
        if (any) { for (const sid of idMap.keys()) delete (moved.sections[sec][day] ??= {})[sid]; moved.sections[sec][day][g.keep] = sum; }
      }
      for (const sid of idMap.keys()) if (moved.names?.[sid]) { delete moved.names[sid]; moved.names[g.keep] = { name: keep.name, code: keep.code }; }
      plan.writes.push({ ref: d.ref, data: moved, merge: false });
      continue;
    }
    // A document can be touched by several groups (e.g. a timetable draft holding Library AND Seminar slots).
    // Each group must build on what the earlier groups already wrote, or the last group's write undoes theirs.
    const prev = plan.writes.find((w) => w.ref.path === d.ref.path && !w.merge);
    const upd = deepReplace(prev ? prev.data : data, idMap, snap);
    for (const [k, v] of Object.entries(snap)) if (k in data) upd[k] = v;
    if (prev) prev.data = upd; else plan.writes.push({ ref: d.ref, data: upd, merge: false });
  }

  // ---- the kept subject remembers the duplicates' codes, so a results file still using one matches it --------
  const oldCodes = [...new Set(subs.slice(1).flatMap((s) => [s.get("code"), ...(s.get("previousCodes") ?? [])]).filter((c) => c && c !== keep.code && !c.includes("__MERGED_") && !(keep.previousCodes ?? []).includes(c)))];
  if (oldCodes.length) { backup(subs[0].ref, keep); plan.writes.push({ ref: subs[0].ref, merge: true, data: { previousCodes: FieldValue.arrayUnion(...oldCodes) } }); console.log(`  kept subject will remember old code(s): ${oldCodes.join(", ")}`); }

  // ---- the duplicate subjects themselves ---------------------------------------------------------------------
  for (const s of subs.slice(1)) {
    const d = s.data();
    // --delete-merged: the duplicate subject document itself is removed (its full data stays in the backup file),
    // so only ONE subject remains. Only safe because everything that pointed at it was re-pointed in this same plan.
    if (flag("delete-merged")) { backup(s.ref, d); plan.deletes.push(s.ref); continue; }
    if (d.mergedInto === g.keep) continue; // already merged on an earlier run - never rename twice
    backup(s.ref, d);
    plan.writes.push({ ref: s.ref, merge: true, data: { code: `${d.code}__MERGED_${s.id.slice(0, 6)}`, name: `${d.name} (merged ${s.id.slice(0, 6)} into ${g.keep})`, nameKey: null, isActive: false, mergedInto: g.keep, mergedAt: new Date().toISOString(), mergedFrom: { code: d.code, name: d.name } } });
  }
}

console.log(`\nPLAN: ${plan.writes.length} write(s), ${plan.deletes.length} delete(s), ${Object.keys(plan.backups).length} doc(s) backed up`);
for (const n of plan.notes) console.log("  note:", n);
console.log(`FOLDED assignments (duplicate teaching assignment merged into its twin): ${plan.resolved.length}`); for (const r of plan.resolved) console.log("  ", r);
console.log(`COLLISIONS (not resolvable automatically): ${plan.collisions.length}`); for (const c of plan.collisions) console.log("  ", c);
console.log(`UNHANDLED: ${plan.unhandled.length}`); for (const u of plan.unhandled) console.log("  ", u);
console.log(`FIELD DIFFERENCES vs kept subject: ${plan.fieldDiffs.length}`); for (const f of plan.fieldDiffs) console.log("  ", f);

// Backups also remember which documents the merge CREATES (renamed assignment ids), so a restore can remove them.
plan.backups.__created = plan.created;
if (flag("backup-only")) { console.log("\nBACKUP ONLY (no database writes). Saved:", writeBackup(`merge-subjects-${collegeId}-PREMERGE`, plan.backups)); process.exit(0); }
if (!apply) { console.log("\nDry run only - nothing written. Add --apply once COLLISIONS and UNHANDLED are 0."); process.exit(0); }
if (plan.fieldDiffs.length && !flag("allow-field-diff")) { console.error("\nRefusing to apply: a duplicate differs from the kept subject in type / credits / hours (see FIELD DIFFERENCES). Confirm it is fine, then add --allow-field-diff."); process.exit(3); }
if ((plan.collisions.length || (plan.unhandled.length && !flag("allow-unhandled")))) { console.error("\nRefusing to apply: resolve the collisions / unhandled references first."); process.exit(2); }

const ops = [...plan.writes.map((w) => ({ t: "w", ...w })), ...plan.deletes.map((ref) => ({ t: "d", ref }))];
// One batch = all-or-nothing. More than that and a failure part-way would leave a half-merged state.
if (ops.length > 450 && !flag("allow-nonatomic")) { console.error(`\nRefusing to apply: ${ops.length} operations do not fit in ONE atomic batch (450). Split the groups into separate runs, or add --allow-nonatomic.`); process.exit(4); }
console.log("\nBackup:", writeBackup(`merge-subjects-${collegeId}-APPLY`, plan.backups));
for (const part of chunk(ops, 450)) {
  const batch = db.batch();
  for (const o of part) o.t === "w" ? batch.set(o.ref, o.data, { merge: !!o.merge }) : batch.delete(o.ref);
  await batch.commit();
}
console.log("Applied. Run scripts/audit-subject-duplicates.mjs to confirm the clashes are gone.");
