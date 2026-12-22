/**
 * Makes the proofs already uploaded for student permissions private.
 *
 * Until now a proof was saved with a permanent download token and "public" caching, so anyone holding the link (a forwarded
 * message, a browser history) could open a medical certificate or an offer letter for ever, and revoking access did nothing.
 * New uploads are saved private (no token). This does the same to the existing ones: it removes the download token and sets
 * private caching. People still open every proof from the Permissions pages, which check who is asking and sign a link that
 * lasts five minutes (api/college/student-permissions/proof).
 *
 *   npx tsx --env-file=.env scripts/secure-permission-proofs.mts             -> DRY RUN (counts, writes nothing)
 *   npx tsx --env-file=.env scripts/secure-permission-proofs.mts --apply     -> writes
 *   options: --college=<collegeId>   one college's folder only
 *
 * RUN IT ONLY AFTER the version that opens proofs through that route is live: once a token is removed, an old direct link
 * stops working (that is the point), and an old page that still links straight to the file would show an error.
 * Safe to repeat: a file that is already private is left alone. Writes backups/permission-proofs-<time>.json with each
 * changed file's previous cache setting and token, so a change can be put back.
 */
import { getAdminStorage } from "../src/lib/firebase/admin";
import { writeBackup } from "./lib/scriptKit.mjs";

const apply = process.argv.includes("--apply");
const college = process.argv.find((a) => a.startsWith("--college="))?.slice(10);
const PRIVATE_CACHE = "private, max-age=300, no-transform";

const bucket = getAdminStorage().bucket();
console.log(apply ? "MODE: APPLY (writing)\n" : "MODE: DRY RUN (no writes) - add --apply to write\n");
console.log(`Bucket: ${bucket.name}\n`);

const [files] = await bucket.getFiles({ prefix: `student-permission-proofs/${college ? `${college}/` : ""}` });
const todo = files.filter((f) => {
  const md = f.metadata as { cacheControl?: string; metadata?: { firebaseStorageDownloadTokens?: string } };
  return !!md.metadata?.firebaseStorageDownloadTokens || /public/i.test(md.cacheControl ?? "");
});
console.log(`Proof files: ${files.length}; still public (token or public caching): ${todo.length}`);

if (todo.length > 0 && apply) {
  const backup = todo.map((f) => {
    const md = f.metadata as { cacheControl?: string; metadata?: { firebaseStorageDownloadTokens?: string } };
    return { name: f.name, cacheControl: md.cacheControl ?? null, firebaseStorageDownloadTokens: md.metadata?.firebaseStorageDownloadTokens ?? null };
  });
  console.log(`Backup written: ${writeBackup("permission-proofs", backup)}`);
  let done = 0;
  for (const f of todo) {
    await f.setMetadata({ cacheControl: PRIVATE_CACHE, metadata: { firebaseStorageDownloadTokens: null } });
    done++;
  }
  console.log(`Made private: ${done}`);
} else if (todo.length > 0) {
  console.log("\nNothing written. Run again with --apply (after the new version is live) to make these private.");
}
