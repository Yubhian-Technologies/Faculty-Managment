// Sets one password on every Supporting Staff login of Vishnu Women's University (VWU).
//
//   node scripts/reset-vwu-staff-passwords.mjs --password=<new password>           dry run: who would be reset
//   node scripts/reset-vwu-staff-passwords.mjs --password=<new password> --apply   resets the passwords
//
// Options:
//   --include-inactive   also staff whose record status is not ACTIVE (resigned, retired ...)
//   --include-elevated   also logins that hold a role other than Supporting Staff (College Office, Librarian ...)
//
// Changes only the password of the Firebase Auth account: no record, role or disabled flag is touched. Staff with no
// login are listed and left as they are (Create Login makes one). An old password cannot be read, so this CANNOT be
// undone. The password is never written to a file; backups/ keeps the list of accounts that were reset.
import { init, parseArgs, writeBackup, banner } from "./lib/scriptKit.mjs";

const COLLEGE_ID = "c3a1195c049c44ca9945"; // Vishnu Women's University

const { apply, opt, flag } = parseArgs();
const password = opt("password") ?? "";
if (password.length < 8 || password.length > 128 || password !== password.trim()) {
  console.error("Give --password=<8 to 128 characters, no space at the start or end>.");
  process.exit(1);
}

const { db, auth } = init();
banner(apply);

const college = db.collection("colleges").doc(COLLEGE_ID);
const collegeSnap = await college.get();
if (!collegeSnap.exists) {
  console.error(`College ${COLLEGE_ID} not found in this project.`);
  process.exit(1);
}
console.log(`College: ${collegeSnap.get("name")}\n`);

const targets = [];
const skipped = { "no login": [], "not active": [], "other role": [], "login missing in Auth": [] };
const seen = new Set();

for (const doc of (await college.collection("supportingStaff").get()).docs) {
  const name = String(doc.get("legalName") || doc.get("nameAsPerPan") || "(no name)").trim();
  const label = `${name} | ${doc.get("department") || "-"} | ${doc.get("employeeId") || doc.id}`;
  const uid = doc.get("userUid");
  if (!uid) { skipped["no login"].push(label); continue; }
  if (seen.has(uid)) continue;
  seen.add(uid);

  const status = doc.get("status") ?? "ACTIVE";
  if (status !== "ACTIVE" && !flag("include-inactive")) { skipped["not active"].push(`${label} | ${status}`); continue; }

  // A staff record can be linked to a login that also runs an office: a shared password would hand that over.
  const [profile, system] = await Promise.all([college.collection("users").doc(uid).get(), db.collection("systemUsers").doc(uid).get()]);
  const roles = [profile.get("role"), system.get("role"), ...(profile.get("roles") ?? []), ...(system.get("roles") ?? [])].filter(Boolean);
  const other = [...new Set(roles.filter((r) => r !== "COLLEGE_STAFF"))];
  if (other.length && !flag("include-elevated")) { skipped["other role"].push(`${label} | ${other.join(", ")}`); continue; }

  try {
    const user = await auth.getUser(uid);
    targets.push({ uid, staffId: doc.id, label, email: user.email ?? "" });
  } catch (err) {
    if (err.code !== "auth/user-not-found") throw err;
    skipped["login missing in Auth"].push(label);
  }
}

for (const [reason, list] of Object.entries(skipped)) {
  if (list.length) console.log(`Skipped - ${reason} (${list.length}):\n  ${list.join("\n  ")}\n`);
}
console.log(`To reset (${targets.length}):\n  ${targets.map((t) => t.label).join("\n  ")}\n`);

if (!apply) {
  console.log("Nothing was changed. Add --apply to reset these passwords.");
  process.exit(0);
}

const done = [];
const failed = [];
for (const t of targets) {
  try {
    await auth.updateUser(t.uid, { password });
    done.push(t);
  } catch (err) {
    failed.push(`${t.label}: ${err.message}`);
  }
}

console.log(`Passwords reset: ${done.length} of ${targets.length}.`);
if (done.length) console.log(`List of reset accounts: ${writeBackup("reset-vwu-staff-passwords", done)}`);
if (failed.length) {
  console.error(`Failed (${failed.length}):\n  ${failed.join("\n  ")}`);
  process.exit(1);
}
