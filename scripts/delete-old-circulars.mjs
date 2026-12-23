// One-off: removes the OLD circulars module's data (colleges/*/circulars, settings/circularSettings,
// settings/circularPermissions, Storage colleges/*/circulars/*). The new Circulars module
// (officialDocuments) does not read any of it. DRY RUN by default - nothing is deleted without --apply.
//
//   node scripts/delete-old-circulars.mjs            # list what would go
//   node scripts/delete-old-circulars.mjs --apply    # delete it
//
// Needs the service-account env vars (FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL, FIREBASE_ADMIN_PRIVATE_KEY).
// Exam circulars (examCirculars) are a different module and are never touched.
import admin from "firebase-admin";

const apply = process.argv.includes("--apply");
admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
    clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
    privateKey: (process.env.FIREBASE_ADMIN_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  }),
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || undefined,
});
const db = admin.firestore();

let docs = 0, files = 0;
const colleges = await db.collection("colleges").get();
for (const c of colleges.docs) {
  const circulars = await c.ref.collection("circulars").get();
  const extra = [c.ref.collection("settings").doc("circularSettings"), c.ref.collection("settings").doc("circularPermissions")];
  const extraExisting = (await Promise.all(extra.map((r) => r.get()))).filter((s) => s.exists);
  console.log(`${c.id}: ${circulars.size} circulars, ${extraExisting.length} settings docs`);
  docs += circulars.size + extraExisting.length;
  if (apply) {
    for (let i = 0; i < circulars.docs.length; i += 400) {
      const batch = db.batch();
      circulars.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    for (const s of extraExisting) await s.ref.delete();
  }
  try {
    const [list] = await admin.storage().bucket().getFiles({ prefix: `colleges/${c.id}/circulars/` });
    files += list.length;
    console.log(`${c.id}: ${list.length} stored files`);
    if (apply) for (const f of list) await f.delete();
  } catch (err) {
    console.log(`${c.id}: storage not checked (${err.message})`);
  }
}
console.log(`${apply ? "Deleted" : "Would delete"} ${docs} documents and ${files} files.${apply ? "" : " Run again with --apply to delete."}`);
