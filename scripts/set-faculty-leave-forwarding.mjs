/**
 * Sets one rule in a college's "Leave Approval by Post": Faculty leave is forwarded by their HOD / unit head and
 * approved by the Principal. Other rules are kept. Requests already waiting are not moved (saving the card does that).
 *
 *   node scripts/set-faculty-leave-forwarding.mjs --college=<id>           -> dry run
 *   node scripts/set-faculty-leave-forwarding.mjs --college=<id> --apply   -> writes, after a backup
 */
import { banner, init, parseArgs, writeBackup } from "./lib/scriptKit.mjs";

const { apply, opt } = parseArgs();
const collegeId = opt("college");
if (!collegeId) { console.error("Pass --college=<id>"); process.exit(1); }
const { db } = init();
banner(apply);
const college = db.collection("colleges").doc(collegeId);
const [info, seats, settings] = await Promise.all([
  college.get(),
  college.collection("roleSeats").where("role", "==", "PRINCIPAL").get(),
  college.collection("settings").doc("general").get(),
]);
const held = seats.docs.filter((d) => d.get("isActive") !== false && d.get("holderUid") && d.get("label") === "Principal");
if (!info.exists || held.length !== 1) { console.error(`Expected one held Principal post, found ${held.length}.`); process.exit(1); }
const before = settings.get("leavePostRouting") ?? null;
const after = { ...(before ?? {}), "role:PANEL_MEMBER": `HOD>seat:${held[0].id}` };
console.log(info.get("name"));
console.log("before:", JSON.stringify(before));
console.log("after: ", JSON.stringify(after));
if (apply) {
  console.log("backup:", writeBackup(`leave-post-routing-${collegeId}`, [{ path: settings.ref.path, exists: settings.exists, leavePostRouting: before }]));
  await settings.ref.set({ leavePostRouting: after }, { mergeFields: ["leavePostRouting"] });
  console.log("stored:", JSON.stringify((await settings.ref.get()).get("leavePostRouting")));
}
