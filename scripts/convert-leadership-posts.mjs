// Moves existing Vice Chancellor / Pro Vice Chancellor / Registrar posts from role VICE_PRINCIPAL to PRINCIPAL
// (src/lib/roles/seatRoles.ts), and recomputes each holder's seatRoles / seatTitle. Every college.
//
//   node scripts/convert-leadership-posts.mjs            dry run: what it would change
//   node scripts/convert-leadership-posts.mjs --apply    changes it
//
// Run after the code that knows these posts is deployed. Safe to run again. The Vice Principal's seat is not touched.
// Backup = the seats and login fields as they were (backups/).
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const { db } = init();
const { apply } = parseArgs();
banner(apply);

const POSTS = ["Vice Chancellor", "Pro Vice Chancellor", "Registrar"];
const postOf = (label) => POSTS.find((t) => t.toLowerCase() === String(label ?? "").trim().replace(/\s+/g, " ").toLowerCase());

const backup = [];
const work = [];
for (const college of (await db.collection("colleges").get()).docs) {
  const seats = (await college.ref.collection("roleSeats").get()).docs;
  for (const seat of seats) {
    const post = seat.get("role") === "VICE_PRINCIPAL" && postOf(seat.get("label"));
    if (!post) continue;
    const holderUid = seat.get("holderUid") || null;
    console.log(`${college.get("name")}: ${post} - ${seat.get("holderName") || "(vacant)"}`);
    work.push({ college, seat, holderUid });
    backup.push({ path: seat.ref.path, data: seat.data() });
  }
}
console.log(`\n${work.length} post(s) to move to Principal level.`);
if (!apply || work.length === 0) process.exit(0);

for (const uid of new Set(work.map((w) => w.holderUid).filter(Boolean))) {
  const w = work.find((x) => x.holderUid === uid);
  const user = await w.college.ref.collection("users").doc(uid).get();
  if (user.exists) backup.push({ path: user.ref.path, data: { seatRoles: user.get("seatRoles") ?? null, seatTitle: user.get("seatTitle") ?? null } });
}
writeBackup("convert-leadership-posts", backup);

for (const { seat } of work) {
  const batch = db.batch();
  batch.update(seat.ref, { role: "PRINCIPAL", updatedAt: new Date() });
  for (const h of (await seat.ref.collection("history").get()).docs) batch.update(h.ref, { role: "PRINCIPAL" });
  await batch.commit();
}
// Same rule as syncHolderAccess (src/lib/roles/seats.ts), for the two fields this change moves.
for (const { college, holderUid } of work) {
  if (!holderUid) continue;
  const userRef = college.ref.collection("users").doc(holderUid);
  if (!(await userRef.get()).exists) continue;
  const held = (await college.ref.collection("roleSeats").where("holderUid", "==", holderUid).get()).docs
    .map((d) => d.data()).filter((s) => s.isActive !== false);
  const principal = held.filter((s) => s.role === "PRINCIPAL").map((s) => postOf(s.label) ?? "Principal");
  const title = ["Principal", ...POSTS].find((t) => principal.includes(t));
  const { FieldValue } = await import("firebase-admin/firestore");
  await userRef.update({
    seatRoles: [...new Set(held.map((s) => s.role))],
    seatTitle: title && title !== "Principal" ? title : FieldValue.delete(),
    updatedAt: new Date(),
  });
}
console.log("Done.");
