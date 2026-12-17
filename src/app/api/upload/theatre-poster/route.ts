export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminStorage } from "@/lib/firebase/admin";
import { imageKind, imageSize } from "@/lib/midBank/imageSize";
import { THEATRE_WRITE_ROLES, theatreError } from "@/lib/theatre/http";

// A movie poster for a show, or (?type=food) the photo of a food item. Real PNG / JPEG bytes only (the claimed type is not trusted), <= 10 MB.
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...THEATRE_WRITE_ROLES);
    const food = new URL(request.url).searchParams.get("type") === "food";
    const what = food ? "image" : "poster";
    let form: FormData;
    try { form = await request.formData(); } catch { return NextResponse.json({ error: "Send the image as multipart form data." }, { status: 400 }); }
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: `Select a ${what === "poster" ? "poster " : ""}image.` }, { status: 400 });
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength === 0) return NextResponse.json({ error: "The image is empty." }, { status: 400 });
    if (buffer.byteLength > MAX_BYTES) return NextResponse.json({ error: `The ${what} must be 10 MB or smaller.` }, { status: 400 });
    const kind = imageKind(buffer);
    if (!kind) return NextResponse.json({ error: "Only PNG or JPEG images are accepted." }, { status: 400 });
    if (!imageSize(buffer)) return NextResponse.json({ error: "Unable to read the image." }, { status: 400 });

    const contentType = kind === "png" ? "image/png" : "image/jpeg";
    const token = randomUUID();
    const path = `${food ? "theatre-food" : "theatre-posters"}/${session.collegeId}/${randomUUID()}.${kind}`;
    const bucket = getAdminStorage().bucket();
    await bucket.file(path).save(buffer, { metadata: { cacheControl: "public, max-age=604800", contentType, metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    return NextResponse.json({ url });
  } catch (err) {
    return theatreError(err, "upload/theatre-poster POST");
  }
}
