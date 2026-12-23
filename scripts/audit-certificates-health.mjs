/**
 * READ-ONLY HEALTH CHECK for the Certificates module. Writes nothing to Firestore or anywhere else.
 *
 * Finds, per college:
 *   1. STUCK        requests that are open (IN_PROGRESS / PENDING_ISSUANCE) with nobody able to act (no pendingRecipientUids)
 *   2. INTERRUPTED  PENDING_ISSUANCE requests that already hold a reserved number (an issue that stopped part-way;
 *                   issuing again reuses the number) and are older than --days (default 2)
 *   3. NO REGISTER  ISSUED requests of a configured type with no issuedCertificates entry
 *   4. NO QR        register entries whose QR record (certificateVerifications/{code}) is missing, or whose revoked
 *                   state differs from the register
 *   5. DUPLICATES   the same certificate number on two register entries
 *   6. LEGACY       open requests of the original No Due prototype (no certificateTypeId) - these use the older
 *                   issue path; useful to know before that path is changed
 *
 * Exit code 0 always (it is a report); read the "ISSUES" total at the end.
 *
 * Usage:
 *   node scripts/audit-certificates-health.mjs                    -> every college
 *   node scripts/audit-certificates-health.mjs --college=<id>     -> one college
 *   node scripts/audit-certificates-health.mjs --days=5           -> interrupted-issue age threshold
 */
import { init, parseArgs } from "./lib/scriptKit.mjs";

const { opt } = parseArgs();
const { db } = init();
console.log("READ-ONLY certificate health check (nothing is written)\n");

const DAY = 24 * 60 * 60 * 1000;
const days = Number(opt("days") ?? 2);
const OPEN = ["IN_PROGRESS", "PENDING_ISSUANCE"];
const when = (v) => (v?.toDate ? v.toDate() : v instanceof Date ? v : v ? new Date(v) : null);
const sample = (ids) => (ids.length > 10 ? `${ids.slice(0, 10).join(", ")} ... (+${ids.length - 10} more)` : ids.join(", "));

const only = opt("college");
const colleges = only ? [db.collection("colleges").doc(only)] : (await db.collection("colleges").get()).docs.map((d) => d.ref);
let issues = 0;

for (const college of colleges) {
  const name = (await college.get()).data()?.name ?? college.id;
  const [requestsSnap, registerSnap] = await Promise.all([
    college.collection("certificateRequests").get(),
    college.collection("issuedCertificates").get(),
  ]);
  if (requestsSnap.empty && registerSnap.empty) continue;
  console.log(`=== ${name} (${college.id}): ${requestsSnap.size} requests, ${registerSnap.size} issued ===`);

  const requests = requestsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const register = registerSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const registerIds = new Set(register.map((r) => r.id));

  const stuck = requests.filter((r) => OPEN.includes(r.status) && (r.pendingRecipientUids ?? []).length === 0).map((r) => r.id);
  const cutoff = Date.now() - days * DAY;
  const interrupted = requests
    .filter((r) => r.status === "PENDING_ISSUANCE" && r.reservedNumber && (when(r.updatedAt)?.getTime() ?? 0) < cutoff)
    .map((r) => `${r.id} (${r.reservedNumber})`);
  const noRegister = requests.filter((r) => r.status === "ISSUED" && r.certificateTypeId && !registerIds.has(r.id)).map((r) => r.id);
  const legacyOpen = requests.filter((r) => !r.certificateTypeId && ["IN_PROGRESS", "PENDING_ISSUANCE", "RETURNED"].includes(r.status)).map((r) => r.id);

  const noQr = [];
  for (let i = 0; i < register.length; i += 100) {
    const slice = register.slice(i, i + 100).filter((r) => r.verificationCode);
    const snaps = await db.getAll(...slice.map((r) => db.collection("certificateVerifications").doc(r.verificationCode)));
    snaps.forEach((s, k) => {
      const r = slice[k];
      if (!s.exists) noQr.push(`${r.id} (QR record missing)`);
      else if (!!s.data()?.revoked !== !!r.revoked) noQr.push(`${r.id} (revoked state differs)`);
    });
  }
  for (const r of register) if (!r.verificationCode) noQr.push(`${r.id} (no code on register entry)`);

  const byNumber = new Map();
  for (const r of register) byNumber.set(r.certificateNumber, [...(byNumber.get(r.certificateNumber) ?? []), r.id]);
  const duplicates = [...byNumber].filter(([, ids]) => ids.length > 1).map(([n, ids]) => `${n}: ${ids.join(" / ")}`);

  const report = (label, list, isIssue = true) => {
    console.log(`  ${label.padEnd(12)} ${String(list.length).padStart(5)}${list.length ? `   ${sample(list)}` : ""}`);
    if (isIssue) issues += list.length;
  };
  report("STUCK", stuck);
  report("INTERRUPTED", interrupted);
  report("NO REGISTER", noRegister);
  report("NO QR", noQr);
  report("DUPLICATES", duplicates);
  report("LEGACY OPEN", legacyOpen, false);
  console.log("");
}

console.log(`ISSUES: ${issues}  (LEGACY OPEN is information only, not counted)`);
