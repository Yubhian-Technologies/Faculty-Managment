export const dynamic = "force-dynamic";

import { validateDocument } from "@/lib/upload/documentContent";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import type { StudentRecord } from "@/types";

const MAX_SIZE = 10 * 1024 * 1024; // 10 MB

// Mirrors upload/faculty-document/route.ts exactly - same guard/size/mime
// pattern, storage path scoped per-student instead of per-faculty. A STUDENT may
// also upload (My Profile > Additional Information), but only into their OWN
// folder: the studentId is resolved from their session, never read from the form.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "STUDENT");

    const formData = await request.formData();
    const file = formData.get("file");
    let studentId = formData.get("studentId");

    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    }
    if (session.role === "STUDENT") {
      const snap = await getAdminDb().collection("colleges").doc(session.collegeId).collection("students").where("uid", "==", session.uid).limit(1).get();
      if (snap.empty) return NextResponse.json({ error: "Student record not found. It may have been deleted." }, { status: 404 });
      if (passwordChangeRequired(snap.docs[0].data() as Pick<StudentRecord, "mustChangePassword">)) return passwordChangeRequiredResponse();
      studentId = snap.docs[0].id;
    }
    if (!studentId || typeof studentId !== "string" || studentId.includes("/")) {
      return NextResponse.json({ error: "studentId is required" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength > MAX_SIZE) {
      return NextResponse.json({ error: "The file is larger than 10 MB. Upload a smaller file." }, { status: 400 });
    }

    // The bytes decide the type: what is stored and served is what the file really is.
    const verdict = validateDocument(buffer, { mime: file.type, name: (file as File).name });
    if (!verdict.ok) return NextResponse.json({ error: verdict.message }, { status: 400 });
    const { ext, contentType } = verdict;
    if (session.role !== "STUDENT") {
      const student = await getAdminDb().collection("colleges").doc(session.collegeId).collection("students").doc(studentId).get();
      if (!student.exists) return NextResponse.json({ error: "Student not found. The record may have been deleted." }, { status: 404 });
    }

    const downloadToken = randomUUID();
    const path = `student-documents/${studentId}/${randomUUID()}.${ext}`;

    const bucket = getAdminStorage().bucket();
    const fileRef = bucket.file(path);
    await fileRef.save(buffer, {
      metadata: { cacheControl: "public, max-age=604800", contentType, metadata: { firebaseStorageDownloadTokens: downloadToken } },
      resumable: false,
    });

    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${downloadToken}`;
    return NextResponse.json({ url, fileName: (file as File).name, fileType: contentType, fileSize: buffer.byteLength }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[upload/student-document POST]", err);
    return NextResponse.json({ error: "Unable to upload the file. Try again." }, { status: 500 });
  }
}
