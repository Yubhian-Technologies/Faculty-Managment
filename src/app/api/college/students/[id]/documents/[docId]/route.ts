export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { removeDocumentFile } from "@/lib/students/removeDocumentFile";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const { id, docId } = await params;

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("studentDocuments").doc(docId);
    const snap = await ref.get();
    const data = snap.data() as { studentId?: string; fileUrl?: string; fileName?: string } | undefined;
    if (!data || data.studentId !== id) {
      return NextResponse.json({ error: "Document not found. It may have been deleted." }, { status: 404 });
    }
    await ref.delete();
    await removeDocumentFile(college, id, data.fileUrl);
    await writeAuditLogSafe(db, session.collegeId, { action: "STUDENT_DOCUMENT_DELETED", performedBy: session.uid, targetId: id, details: { documentId: docId, fileName: data.fileName ?? "" } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/[id]/documents/[docId] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
