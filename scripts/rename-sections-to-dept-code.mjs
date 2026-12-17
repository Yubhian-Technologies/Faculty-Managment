// A department's short code was changed after its sections were created, so their names still carry the OLD code
// (department code CAD, sections CSD-A / CSD-B). The app now renames a department's sections itself when its code
// changes (src/lib/departments/sectionCodeRename.ts); this script does the same ONCE for a change made before that.
//
// For one department it swaps the old code prefix of each section's name for the department's CURRENT code
// (CSD-A -> CAD-A, a bare "CSD" -> "CAD") and moves the section's already-enrolled students along (students are
// keyed by department + section NAME + year + course). A name that does not start with the old code is left alone, and
// so is a section whose new name would land on an existing one.
//
// DRY RUN by default (prints the plan, writes nothing). --apply writes, after saving the list of renamed sections and
// their students to backups/ (to undo: swap --from and the current code back). Idempotent.
//
//   node scripts/rename-sections-to-dept-code.mjs --college=vishnu --dept=CAD --from=CSD
//   node scripts/rename-sections-to-dept-code.mjs --college=vishnu --dept=CAD --from=CSD --apply
//
// --dept = the department's CURRENT short code or its name; --from = the old code; --college = text in the college id or name.

import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply, opt } = parseArgs();
banner(apply);

const only = (opt("college") ?? "").toLowerCase();
const deptArg = (opt("dept") ?? "").trim().toUpperCase();
const from = (opt("from") ?? "").trim().toUpperCase();
if (!deptArg || !from) { console.error("Give --dept=<current code or name> and --from=<old code>."); process.exit(1); }

const colleges = (await db.collection("colleges").get()).docs.filter(
  (d) => !only || d.id.toLowerCase().includes(only) || String(d.get("name") ?? "").toLowerCase().includes(only),
);

const backup = [];
for (const c of colleges) {
  const col = c.ref;
  const depts = (await col.collection("departments").get()).docs.filter(
    (d) => String(d.get("code") ?? "").toUpperCase() === deptArg || String(d.get("name") ?? "").toUpperCase() === deptArg,
  );
  for (const dept of depts) {
    const to = String(dept.get("code") ?? "").toUpperCase();
    const deptName = dept.get("name");
    if (!to || to === from) { console.log(`${c.id} / ${deptName}: code is already ${to || "(blank)"} - nothing to do`); continue; }
    const collectionRefs = (await col.listCollections()).filter((r) => !["sections", "students"].includes(r.id));
    const sections = (await col.collection("sections").where("department", "==", deptName).get()).docs;
    const taken = new Set(sections.map((s) => `${s.get("courseId") ?? ""}|${s.get("year") ?? 0}|${String(s.get("name") ?? "").toUpperCase()}|${(s.get("secondaryDepartments")?.[0] ?? "").toLowerCase()}`));
    for (const s of sections) {
      const name = String(s.get("name") ?? "");
      const up = name.toUpperCase();
      const next = up === from ? to : up.startsWith(`${from}-`) ? `${to}${name.slice(from.length)}` : null;
      if (!next) continue;
      const key = `${s.get("courseId") ?? ""}|${s.get("year") ?? 0}|${next.toUpperCase()}|${(s.get("secondaryDepartments")?.[0] ?? "").toLowerCase()}`;
      if (taken.has(key)) { console.log(`  SKIP ${name}: ${next} already exists`); continue; }
      taken.add(key);
      const q = (field) => {
        let query = col.collection("students").where(field, "==", deptName).where("section", "==", name).where("year", "==", s.get("year") ?? 0);
        if (s.get("courseId")) query = query.where("courseId", "==", s.get("courseId"));
        return query.get();
      };
      const [a, b] = await Promise.all([q("department"), q("secondaryDepartment")]);
      const students = new Map([...a.docs, ...b.docs].map((d) => [d.id, d]));
      console.log(`  [${c.get("name") ?? c.id}] ${deptName} Y${s.get("year")} ${name} -> ${next}  (${students.size} students)`);
      const copies = [];
      // Every collection of the college that keeps a copy of the section name beside the section id (teaching load,
      // drafts, requests, attendance sessions, marks sheets, question banks ...): found by sectionId, changed only when
      // its sectionName is exactly the old name.
      for (const ref of collectionRefs) {
        for (const d of (await ref.where("sectionId", "==", s.id).get()).docs) {
          if ((d.get("sectionName") ?? "") === name) copies.push(d);
        }
      }
      console.log(`    + ${copies.length} records carrying the name`);
      backup.push({ college: c.id, sectionId: s.id, from: name, to: next, studentIds: [...students.keys()], nameCopyPaths: copies.map((d) => d.ref.path) });
      if (apply) {
        const now = new Date();
        let batch = db.batch(), ops = 0;
        const flush = async () => { if (ops) { await batch.commit(); batch = db.batch(); ops = 0; } };
        batch.update(s.ref, { name: next, updatedAt: now }); ops++;
        for (const d of copies) { batch.update(d.ref, { sectionName: next }); if (++ops >= 400) await flush(); }
        for (const d of students.values()) { batch.update(d.ref, { section: next, updatedAt: now }); if (++ops >= 400) await flush(); }
        await flush();
      }
    }
  }
}
if (apply && backup.length) console.log("Backup saved:", writeBackup("rename-sections-to-dept-code", backup));
console.log(apply ? "Done." : "Dry run only - add --apply to write.");
