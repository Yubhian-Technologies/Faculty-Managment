export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getAdminStorage } from "@/lib/firebase/admin";
import { requireRole } from "@/lib/auth/verifySession";
import { failure } from "@/lib/bugReports/http";
import { SCREENSHOT_PREFIX } from "@/lib/bugReports/rules";
import { REPORTER_ROLES } from "@/lib/bugReports/types";

// One screenshot (PNG or JPEG) for a report, from any signed-in role. Checked by content, not by file name.
const MAX_SIZE = 4 * 1024 * 1024; // below the serverless request-body limit

const TYPES: Record<string, { ext: string; contentType: string; magic: number[] }> = {
  png: { ext: "png", contentType: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { ext: "jpg", contentType: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
};

function sniff(buf: Buffer): keyof typeof TYPES | null {
  for (const [key, t] of Object.entries(TYPES)) if (t.magic.every((b, i) => buf[i] === b)) return key as keyof typeof TYPES;
  return null;
}

export async function POST(request: Request) {
  try {
    const session = await requireRole(...REPORTER_ROLES);
    let form: FormData;
    try { form = await request.formData(); } catch { return NextResponse.json({ error: "Send the file as multipart form data" }, { status: 400 }); }
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Select a screenshot to upload." }, { status: 400 });

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength === 0) return NextResponse.json({ error: "The file is empty" }, { status: 400 });
    if (buffer.byteLength > MAX_SIZE) return NextResponse.json({ error: "The screenshot exceeds the 4 MB limit." }, { status: 400 });
    const kind = sniff(buffer);
    if (!kind) return NextResponse.json({ error: "Only PNG or JPEG images are accepted" }, { status: 400 });

    const { ext, contentType } = TYPES[kind];
    const token = randomUUID();
    const path = `${SCREENSHOT_PREFIX}${session.uid}/${randomUUID()}.${ext}`;
    const bucket = getAdminStorage().bucket();
    await bucket.file(path).save(buffer, { metadata: { cacheControl: "public, max-age=604800", contentType, metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });

    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
    return NextResponse.json({ url, name: (file as File).name || `screenshot.${ext}`, size: buffer.byteLength });
  } catch (err) {
    return failure(err, "upload/bug-report POST");
  }
}
