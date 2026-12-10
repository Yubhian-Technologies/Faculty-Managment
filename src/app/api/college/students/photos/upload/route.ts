export const dynamic = "force-dynamic";
export const maxDuration = 30;

import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { MAX_PHOTO_BYTES, PHOTO_WIDTH } from "@/lib/students/photoUpload";

// Upload photos, step 2 (College Office): one student's photo (multipart: studentId, file, replace = "1" to replace
// an existing photo). Re-encoded here whatever the browser sent - resized to 400 px wide, JPEG, every bit of camera /
// GPS data dropped - then saved where the Office's own photo edit saves it: students/{id}.profilePhotoUrl and the
// login's avatar (users/{uid}, systemUsers/{uid}) in one batch.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");
    let form: FormData;
    try { form = await request.formData(); } catch { return NextResponse.json({ error: "Select the photo to upload." }, { status: 400 }); }
    const studentId = String(form.get("studentId") ?? "");
    const replace = form.get("replace") === "1";
    const file = form.get("file");
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(studentId)) return NextResponse.json({ error: "Student not found. It may have been deleted." }, { status: 404 });
    if (!(file instanceof Blob) || !file.size) return NextResponse.json({ error: "Select the photo to upload." }, { status: 400 });
    if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "The photo must be 2 MB or smaller." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("students").doc(studentId);
    const st = (await ref.get()).data() as { profilePhotoUrl?: string; uid?: string; rollNumber?: string } | undefined;
    if (!st) return NextResponse.json({ error: "Student not found. It may have been deleted." }, { status: 404 });
    if (st.profilePhotoUrl && !replace) return NextResponse.json({ error: "This student already has a photo.", code: "HAS_PHOTO" }, { status: 409 });

    let jpeg: Buffer;
    try {
      jpeg = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize({ width: PHOTO_WIDTH, withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    } catch {
      return NextResponse.json({ error: "This file is not a photo that can be read (use JPEG or PNG)." }, { status: 400 });
    }
    const bucket = getAdminStorage().bucket();
    const path = `profile-photos/student_${studentId}_${Date.now()}.jpg`;
    const token = randomUUID();
    await bucket.file(path).save(jpeg, { metadata: { contentType: "image/jpeg", cacheControl: "public, max-age=31536000", metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;

    const now = new Date();
    const batch = db.batch();
    batch.update(ref, { profilePhotoUrl: url, updatedAt: now });
    if (st.uid) {
      const login = college.collection("users").doc(st.uid);
      if ((await login.get()).exists) batch.update(login, { profilePhotoUrl: url, updatedAt: now });
      batch.set(db.collection("systemUsers").doc(st.uid), { profilePhotoUrl: url }, { merge: true });
    }
    await batch.commit();
    await writeAuditLogSafe(db, session.collegeId, { action: "STUDENT_DETAILS_UPDATED", performedBy: session.uid, targetId: studentId, details: { fields: ["profilePhotoUrl"], via: "Upload Photos", replaced: !!st.profilePhotoUrl, rollNumber: st.rollNumber ?? null } });
    return NextResponse.json({ ok: true, url });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/photos/upload POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
