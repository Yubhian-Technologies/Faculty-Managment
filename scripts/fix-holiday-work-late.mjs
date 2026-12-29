/**
 * One-time fix: holiday check-ins (attendanceRecords with `holidayWork`) saved before 27/12/2026 kept the college's
 * normal cut-off in `lateAfter`, so screens showed them "Late". A day off has no cut-off: set `lateAfter` to
 * HOLIDAY_WORK_LATE_AFTER ("23:59", lib/attendance/holidayWork.ts) on those records only. Nothing else changes, and the
 * check-in never added a late count for them, so no leave balance moves.
 *
 * DRY RUN by default (lists what it would change); --apply writes after saving a backup.
 * Usage: node scripts/fix-holiday-work-late.mjs [--college=<id>] [--apply]
 */
import { banner, init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";

const NO_CUTOFF = "23:59";
const { apply, opt } = parseArgs();
const { db } = init();
banner(apply);

const colleges = opt("college") ? [await db.collection("colleges").doc(opt("college")).get()] : (await db.collection("colleges").get()).docs;
const todo = [];
for (const c of colleges) {
  const snap = await c.ref.collection("attendanceRecords").where("holidayWork.kind", "in", ["HOLIDAY", "SUNDAY"]).get();
  for (const d of snap.docs) {
    const r = d.data();
    if (r.lateAfter === NO_CUTOFF) continue;
    todo.push({ path: d.ref.path, college: c.get("name") ?? c.id, name: r.facultyName, date: r.date?.toDate?.().toISOString().slice(0, 10) ?? d.id.split("_").pop(), checkIn: r.checkIn, lateAfter: r.lateAfter ?? null });
  }
}
for (const t of todo) console.log(`${t.college} | ${t.name} | ${t.date} | check-in ${t.checkIn} | lateAfter ${t.lateAfter} -> ${NO_CUTOFF}`);
console.log(`\n${todo.length} holiday check-in record(s) to fix.`);
if (!apply || todo.length === 0) process.exit(0);

console.log("Backup:", writeBackup("fix-holiday-work-late", todo));
let n = 0;
for (const t of todo) { await db.doc(t.path).update({ lateAfter: NO_CUTOFF, updatedAt: new Date() }); n++; }
console.log(`Fixed ${n} record(s).`);
