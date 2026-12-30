export const dynamic = "force-dynamic";

import { validateDocument } from "@/lib/upload/documentContent";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminStorage } from "@/lib/firebase/admin";

const MAX_SIZE = 5 * 1024 * 1024; // 5 MB
export async function POST(request: Request) {
  try {
    const session = await requireRole(
      "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER",
      "COLLEGE_OFFICE", "ADMINISTRATION", "SUPER_ADMIN"
    );

    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength > MAX_SIZE) {
      return NextResponse.json({ error: "The file is larger than 5 MB. Upload a smaller file." }, { status: 400 });
    }

    // The bytes decide the type: what is stored and served is what the file really is.
    const verdict = validateDocument(buffer, { mime: file.type, name: (file as File).name });
    if (!verdict.ok) return NextResponse.json({ error: verdict.message }, { status: 400 });
    const { ext, contentType } = verdict;

    const downloadToken = randomUUID();
    const path = `degree-certificates/${session.uid}/${randomUUID()}.${ext}`;

    const bucket = getAdminStorage().bucket();
    const fileRef = bucket.file(path);

    await fileRef.save(buffer, {
      metadata: {
        contentType,
        cacheControl: "public, max-age=604800",
        metadata: { firebaseStorageDownloadTokens: downloadToken },
      },
      resumable: false,
    });

    const encodedPath = encodeURIComponent(path);
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodedPath}?alt=media&token=${downloadToken}`;

    return NextResponse.json({ url }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[upload/certificate POST]", err);
    return NextResponse.json({ error: "Unable to upload the file. Try again." }, { status: 500 });
  }
}
