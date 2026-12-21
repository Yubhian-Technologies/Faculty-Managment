/**
 * Cancels repeats of the same permission request (same person, day and times), left from before submissions were
 * idempotent. Keeps the approved one, else the oldest. Nothing is deleted; each change gets an audit log entry.
 *   node scripts/dedupe-permission-requests.mjs [--college=<id>]            dry run
 *   node scripts/dedupe-permission-requests.mjs [--college=<id>] --apply    write (backup saved first)
 */
import { init, parseArgs, banner, writeBackup } from "./lib/scriptKit.mjs";

const { apply, opt } = parseArgs();
banner(apply);
const { db } = init();

const made = (r) => r.createdAt?.toMillis?.() ?? 0;
const only = opt("college");
const colleges = only ? [only] : (await db.collection("colleges").listDocuments()).map((d) => d.id);
const extras = [];
for (const collegeId of colleges) {
  const snap = await db.collection("colleges").doc(collegeId).collection("permissionRequests").get();
  const groups = new Map();
  for (const d of snap.docs) {
    const r = d.data();
    if (r.status === "CANCELLED" || r.status === "REJECTED") continue;
    const key = [r.uid, r.date, r.fromTime, r.toTime].join("|");
    groups.set(key, [...(groups.get(key) ?? []), { collegeId, ref: d.ref, id: d.id, ...r }]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => Number(b.status === "APPROVED") - Number(a.status === "APPROVED") || made(a) - made(b));
    const [keep, ...rest] = g;
    console.log(`${collegeId} ${keep.date} ${keep.fromTime}-${keep.toTime}: keep ${keep.id} (${keep.status}), cancel ${rest.map((r) => `${r.id} (${r.status})`).join(", ")}`);
    extras.push(...rest.map((r) => ({ ...r, duplicateOf: keep.id })));
  }
}
console.log(`\n${extras.length} duplicate request(s).`);
if (apply && extras.length) {
  console.log(`Backup: ${writeBackup("dedupe-permission-requests", extras.map(({ ref, ...r }) => ({ path: ref.path, ...r })))}`);
  for (const r of extras) {
    const now = new Date();
    const batch = db.batch();
    batch.update(r.ref, { status: "CANCELLED", pendingKey: null, duplicateOf: r.duplicateOf, updatedAt: now });
    batch.set(db.collection("colleges").doc(r.collegeId).collection("auditLogs").doc(), {
      collegeId: r.collegeId,
      action: "PERMISSION_DUPLICATE_CANCELLED",
      performedBy: "SYSTEM",
      performedByName: "Duplicate cleanup script",
      metadata: { requestId: r.id, duplicateOf: r.duplicateOf, previousStatus: r.status, date: r.date },
      timestamp: now,
    });
    await batch.commit();
  }
  console.log("Done.");
}
