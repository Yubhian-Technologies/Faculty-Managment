// Student permission proofs used to be saved with a public download token, so anyone holding the link could open the
// file without signing in. New uploads get none and the screens read proofs through a signed-in route. This removes the
// token from the files uploaded BEFORE that change, so their old links stop working. Run it AFTER that change is deployed.
//
//   node scripts/revoke-proof-links.mjs            -> DRY RUN (counts, writes nothing)
//   node scripts/revoke-proof-links.mjs --apply    -> removes the tokens
//
// Needs FIREBASE_ADMIN_* and NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET (.env). Safe to repeat. The old tokens are saved to
// backups/ first (it is gitignored; keep that file private - a token in it opens its file if put back).
import { getStorage } from "firebase-admin/storage";
import { init, writeBackup } from "./lib/scriptKit.mjs";

const apply = process.argv.includes("--apply");
const bucketName = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
init();
if (!bucketName) throw new Error("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET is not set");
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");

const [files] = await getStorage().bucket(bucketName).getFiles({ prefix: "student-permission-proofs/" });
const open = files.filter((f) => f.metadata.metadata?.firebaseStorageDownloadTokens);
console.log(`${files.length} proof files, ${open.length} still open by link`);

if (apply && open.length) {
  writeBackup("revoke-proof-links", open.map((f) => ({ path: f.name, cacheControl: f.metadata.cacheControl ?? null, token: f.metadata.metadata.firebaseStorageDownloadTokens })));
  for (let i = 0; i < open.length; i += 20) {
    await Promise.all(open.slice(i, i + 20).map((f) => f.setMetadata({ cacheControl: "private, no-store", metadata: { firebaseStorageDownloadTokens: null } })));
  }
  console.log(`Removed the download token from ${open.length} files`);
}
