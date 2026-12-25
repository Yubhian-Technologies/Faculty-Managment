export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { actorName } from "@/lib/midBank/server";
import { CURRICULUM_ROLES, subjectErrorResponse } from "@/lib/subjects/http";
import { SyllabusService } from "@/lib/subjects/services/SyllabusService";
import { expireCatalogSubjects } from "@/lib/timetable/catalogSubjects";

// A subject's syllabus PDF document: uploaded (POST multipart `file`) or removed (DELETE) by
// Academics / Principal / VP, or by the HOD of a Subject Department of the subject. PDF only, up to 10 MB.
// Freeze-state validation, history recording, and superseded Storage cleanup are handled atomically by SyllabusService.

type Params = { params: Promise<{ id: string }> };
const MAX_SIZE = 10 * 1024 * 1024;

export async function POST(request: Request, { params }: Params) {
  let uploadedPath: string | null = null;
  const bucket = getAdminStorage().bucket();
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...CURRICULUM_ROLES, "HOD");
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength > MAX_SIZE) return NextResponse.json({ error: "The file is larger than 10 MB. Upload a smaller file." }, { status: 400 });
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return NextResponse.json({ error: "Only PDF files are accepted" }, { status: 400 });

    const token = randomUUID();
    uploadedPath = `subject-syllabi/${session.collegeId}/${id}/${randomUUID()}.pdf`;
    await bucket.file(uploadedPath).save(buffer, {
      metadata: { cacheControl: "public, max-age=604800", contentType: "application/pdf", metadata: { firebaseStorageDownloadTokens: token } },
      resumable: false,
    });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(uploadedPath)}?alt=media&token=${token}`;
    const fileName = ((file as File).name || "syllabus.pdf").slice(0, 200);

    const db = getAdminDb();
    const name = (await actorName(db, session.collegeId, session.uid)) || session.email;
    try {
      await new SyllabusService(db)
        .setPdfDocument({
          actor: { uid: session.uid, role: session.role, collegeId: session.collegeId, name },
          subjectId: id,
          file: { url, fileName },
        })
        .finally(() => expireCatalogSubjects(session.collegeId));
    } catch (txErr) {
      // Roll back newly uploaded blob if Firestore rejected the update (e.g. 403/409).
      await bucket.file(uploadedPath).delete({ ignoreNotFound: true }).catch(() => {});
      throw txErr;
    }

    return NextResponse.json({ syllabusUrl: url, syllabusFileName: fileName });
  } catch (err) {
    return subjectErrorResponse(err, "[subjects/[id]/syllabus POST]");
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...CURRICULUM_ROLES, "HOD");
    const db = getAdminDb();
    const name = (await actorName(db, session.collegeId, session.uid)) || session.email;
    await new SyllabusService(db)
      .setPdfDocument({
        actor: { uid: session.uid, role: session.role, collegeId: session.collegeId, name },
        subjectId: id,
        file: null,
      })
      .finally(() => expireCatalogSubjects(session.collegeId));
    return NextResponse.json({ success: true });
  } catch (err) {
    return subjectErrorResponse(err, "[subjects/[id]/syllabus DELETE]");
  }
}
