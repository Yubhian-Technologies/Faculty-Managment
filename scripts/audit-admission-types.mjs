// READ-ONLY: dumps every distinct (Admission Type, Student Type, status) per college with its student count, for checking
// how the Students page groups Admission Types. Prints a JSON file path; src/lib/students/admissionGrouping.test.ts reads rules.
//   node scripts/audit-admission-types.mjs [--college=<id>] [--out=<file>]
import { writeFileSync } from "node:fs";
import { init, parseArgs } from "./lib/scriptKit.mjs";
const { db } = init();
const { opt } = parseArgs();
console.log("MODE: READ ONLY\n");
const out = {};
for (const c of (await db.collection("colleges").get()).docs.filter((d) => !opt("college") || d.id === opt("college"))) {
  const snap = await c.ref.collection("students").get();
  if (!snap.size) continue;
  const m = new Map();
  for (const d of snap.docs) {
    const x = d.data();
    const k = JSON.stringify([String(x.admissionType ?? ""), String(x.studentType ?? ""), String(x.status ?? "")]);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  out[`${c.get("name")} (${c.id})`] = [...m].map(([k, n]) => ({ v: JSON.parse(k), n }));
}
const file = opt("out") ?? "admission-values.json";
writeFileSync(file, JSON.stringify(out, null, 1));
console.log("Saved", file);
