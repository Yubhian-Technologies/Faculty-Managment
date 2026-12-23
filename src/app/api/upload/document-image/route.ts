export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminStorage } from "@/lib/firebase/admin";
import { DOCUMENT_AUTHOR_ROLES } from "@/lib/officialDocuments/roles";

const MAX_SIZE = 5 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg"]);

// An image for a document body. Real PNG / JPEG only (checked by the file's own first bytes, not its name).
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...DOCUMENT_AUTHOR_ROLES);
    const file = (await request.formData()).get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Select an image to upload." }, { status: 400 });
    const buffer = Buffer.from(await (file as File).arrayBuffer());
    if (buffer.byteLength > MAX_SIZE) return NextResponse.json({ error: "The image is larger than 5 MB." }, { status: 400 });
    const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const type = isPng ? "image/png" : isJpg ? "image/jpeg" : "";
    if (!TYPES.has(type)) return NextResponse.json({ error: "Upload a PNG or JPEG image." }, { status: 400 });
    const path = `colleges/${session.collegeId}/official-documents/${Date.now()}_${randomUUID().slice(0, 8)}.${isPng ? "png" : "jpg"}`;
    const token = randomUUID();
    const bucket = getAdminStorage().bucket();
    await bucket.file(path).save(buffer, { metadata: { cacheControl: "public, max-age=604800", contentType: type, metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });
    return NextResponse.json({ url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}` });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[upload/document-image POST]", err);
    return NextResponse.json({ error: "Unable to upload the image. Try again." }, { status: 500 });
  }
}
