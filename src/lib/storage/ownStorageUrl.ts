// Is this link a file in OUR Firebase Storage? Anyone can create a bucket on the same host, so the host alone
// proves nothing: a link into another bucket serves whatever its owner put there.

const STORAGE_HOST = "firebasestorage.googleapis.com";

/** The bucket we are configured with, under both names Firebase gives a project's default bucket. */
function ownBuckets(): string[] {
  const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  if (!bucket) return [];
  const project = bucket.replace(/\.(appspot\.com|firebasestorage\.app)$/, "");
  return project === bucket ? [bucket] : [`${project}.appspot.com`, `${project}.firebasestorage.app`];
}

/** The object path of a download link into our bucket, or null for any other link. */
export function ownStorageObjectPath(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.host !== STORAGE_HOST) return null;
    const match = /^\/v0\/b\/([^/]+)\/o\/([^/]+)$/.exec(parsed.pathname);
    if (!match || !ownBuckets().includes(match[1])) return null;
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}
