import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getAdminStorage } from "@/lib/firebase/admin";
import { validateDocument } from "@/lib/upload/documentContent";

// The one place the eight Research & Innovation document uploads (api/upload/{consultancy,hackathon,innovation,ipr,phd,
// research-service,seed-funding,sponsored-project}-doc) read, judge and store a file. Each route keeps its OWN role guard
// (requireCollegeMember) and passes the session in; this never decides who may upload.
//
//   - the file is judged by its bytes (lib/upload/documentContent.ts); the MIME type and the name only have to agree with them;
//   - the stored (and later served) Content-Type is the one the bytes proved, never `file.type`;
//   - size is refused from the request header and from the part before the file is copied, and an unreadable / non-multipart
//     body is a 400 (it used to fall through to a 500);
//   - the storage path is under the uploader's own uid, `kind` only picks a whitelisted subfolder.

export const MAX_RND_DOC_SIZE = 10 * 1024 * 1024; // 10 MB - matches DocumentUploadField's own cap
const MULTIPART_OVERHEAD = 1024 * 1024; // boundaries and the small text fields around the file

const TOO_BIG = "The file is larger than 10 MB. Upload a smaller file.";
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function handleRndDocUpload(
  request: Request,
  session: { collegeId: string; uid: string },
  opts: { folder: string; kinds: readonly string[] },
): Promise<NextResponse> {
  const declaredLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RND_DOC_SIZE + MULTIPART_OVERHEAD) return bad(TOO_BIG);

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return bad("Unable to read the upload. Send the file as multipart form data.");
  }
  const file = formData.get("file");
  if (!file || typeof file === "string") return bad("Select a file to upload.");
  if (file.size > MAX_RND_DOC_SIZE) return bad(TOO_BIG);

  const kindRaw = formData.get("kind");
  const kind = typeof kindRaw === "string" && opts.kinds.includes(kindRaw) ? kindRaw : "other";

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength > MAX_RND_DOC_SIZE) return bad(TOO_BIG);

  const verdict = validateDocument(buffer, { mime: file.type, name: (file as File).name });
  if (!verdict.ok) return bad(verdict.message);

  const downloadToken = randomUUID();
  const path = `${opts.folder}/${session.collegeId}/${session.uid}/${kind}/${randomUUID()}.${verdict.ext}`;
  const bucket = getAdminStorage().bucket();
  await bucket.file(path).save(buffer, {
    metadata: { cacheControl: "public, max-age=604800", contentType: verdict.contentType, metadata: { firebaseStorageDownloadTokens: downloadToken } },
    resumable: false,
  });

  const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${downloadToken}`;
  return NextResponse.json({ url }, { status: 200 });
}
