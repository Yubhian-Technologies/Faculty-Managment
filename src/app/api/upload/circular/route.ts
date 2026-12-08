export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminStorage } from "@/lib/firebase/admin";

const MAX_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/jpg",
];

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "PANEL_MEMBER", "COLLEGE_OFFICE", "COLLEGE_STAFF", "DEAN", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS");
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    if (file.type && !ALLOWED_TYPES.includes(file.type) && file.type !== "application/octet-stream") {
      if (!file.type.startsWith("image/") && !file.type.includes("pdf") && !file.type.includes("word")) {
        return NextResponse.json({ error: "Only PDF, DOC, images allowed" }, { status: 400 });
      }
    }
    const buffer = Buffer.from(await (file as File).arrayBuffer());
    if (buffer.byteLength > MAX_SIZE) return NextResponse.json({ error: "File exceeds 10 MB" }, { status: 400 });
    const filename = `${Date.now()}_${(file as File).name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const path = `colleges/${session.collegeId}/circulars/${filename}`;
    const downloadToken = randomUUID();
    const bucket = getAdminStorage().bucket();
    const fileRef = bucket.file(path);
    await fileRef.save(buffer, {
      metadata: { cacheControl: "public, max-age=604800", contentType: (file as File).type || "application/octet-stream", metadata: { firebaseStorageDownloadTokens: downloadToken } },
      resumable: false,
    });
    const encodedPath = encodeURIComponent(path);
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodedPath}?alt=media&token=${downloadToken}`;
    return NextResponse.json({ url, fileName: (file as File).name }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[upload/circular POST]", err);
    return NextResponse.json({ error: "Unable to upload the file. Try again." }, { status: 500 });
  }
}
