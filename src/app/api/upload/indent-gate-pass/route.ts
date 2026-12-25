export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminStorage } from "@/lib/firebase/admin";

const MAX_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/jpg",
  "image/png",
]);

export async function POST(request: Request) {
  try {
    const session = await requireCollegeContext(request, "PURCHASE_DEPT", "SUPER_ADMIN");
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    }

    const mime = (file as File).type || "";
    if (mime && !ALLOWED_TYPES.has(mime) && mime !== "application/octet-stream") {
      return NextResponse.json({ error: "Only PDF, JPEG, or PNG files are allowed." }, { status: 400 });
    }

    const buffer = Buffer.from(await (file as File).arrayBuffer());
    if (buffer.byteLength === 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }
    if (buffer.byteLength > MAX_SIZE) {
      return NextResponse.json({ error: "File exceeds 5 MB." }, { status: 400 });
    }

    const originalName = (file as File).name || "gate-pass.pdf";
    const filename = `${Date.now()}_${originalName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const path = `colleges/${session.collegeId}/indentGatePasses/${filename}`;
    const downloadToken = randomUUID();
    const bucket = getAdminStorage().bucket();
    const fileRef = bucket.file(path);

    await fileRef.save(buffer, {
      metadata: {
        cacheControl: "public, max-age=604800",
        contentType: mime || "application/octet-stream",
        metadata: { firebaseStorageDownloadTokens: downloadToken },
      },
      resumable: false,
    });

    const encodedPath = encodeURIComponent(path);
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodedPath}?alt=media&token=${downloadToken}`;
    return NextResponse.json({ url, fileName: originalName }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json(
        { error: "You do not have access, or your session has expired. Sign in again to continue." },
        { status: 401 }
      );
    }
    console.error("[upload/indent-gate-pass POST]", err);
    return NextResponse.json({ error: "Unable to upload gate pass. Try again." }, { status: 500 });
  }
}
