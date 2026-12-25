/**
 * READ ONLY. Lists which Faculty Group each faculty record would land in and what needs a look first
 * (src/lib/faculty/groupAudit.ts). Writes nothing to the database.
 *
 *   npx tsx --env-file=.env scripts/audit-faculty-groups.mts                  -> every college
 *   npx tsx --env-file=.env scripts/audit-faculty-groups.mts --college=<id>   -> one college
 *
 * Saves a CSV per college in backups/ (git-ignored: it holds personal data).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { getAdminDb } from "../src/lib/firebase/admin";
import { auditFacultyGroups } from "../src/lib/faculty/groupAudit";
import { FACULTY_GROUP_LABELS, type FacultyGroup } from "../src/lib/faculty/facultyGroup";

const only = process.argv.find((a) => a.startsWith("--college="))?.slice(10);
const db = getAdminDb();
console.log(`READ ONLY. Firebase project: ${process.env.FIREBASE_ADMIN_PROJECT_ID}\n`);

// A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
mkdirSync("backups", { recursive: true });

const colleges = only ? [await db.collection("colleges").doc(only).get()] : (await db.collection("colleges").get()).docs;
for (const c of colleges) {
  if (!c.exists) { console.error(`College not found: ${c.id}`); process.exitCode = 1; continue; }
  const rows = await auditFacultyGroups(db, c.id);
  const count = (g: FacultyGroup) => rows.filter((r) => r.group === g).length;
  const flagged = rows.filter((r) => r.flags.length > 0);
  console.log(`${c.get("name") ?? c.id} (${c.id}): ${rows.length} faculty; ` +
    (Object.keys(FACULTY_GROUP_LABELS) as FacultyGroup[]).map((g) => `${FACULTY_GROUP_LABELS[g]} ${count(g)}`).join(", ") +
    `; ${flagged.length} to check`);
  if (!rows.length) continue;
  const header = ["Faculty ID", "Employee ID", "Name", "Department", "Designation", "Status", "Employee Category", "Old Employment Type", "Faculty Group", "To Check"];
  const lines = rows.map((r) => [r.facultyId, r.employeeId, r.name, r.department, r.designation, r.status, r.employeeCategory, r.employmentType, FACULTY_GROUP_LABELS[r.group], r.flags.join("; ")]);
  const file = `backups/faculty-groups-${c.id}-${stamp}.csv`;
  writeFileSync(file, "﻿" + [header, ...lines].map((l) => l.map(cell).join(",")).join("\r\n"));
  console.log(`  ${file}`);
}
