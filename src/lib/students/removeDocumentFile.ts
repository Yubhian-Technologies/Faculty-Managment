import type { DocumentReference } from "firebase-admin/firestore";
import { getAdminStorage } from "@/lib/firebase/admin";
import { ownStorageObjectPath } from "@/lib/storage/ownStorageUrl";

/**
 * After a student document record is deleted: removes its file, but only one inside this student's own folder that no
 * other record still points at. A failure is logged and never undoes the delete.
 */
export async function removeDocumentFile(college: DocumentReference, studentId: string, fileUrl: unknown): Promise<void> {
  try {
    if (typeof fileUrl !== "string") return;
    const path = ownStorageObjectPath(fileUrl);
    if (!path?.startsWith(`student-documents/${studentId}/`)) return;
    const stillUsed = await college.collection("studentDocuments").where("fileUrl", "==", fileUrl).limit(1).get();
    if (!stillUsed.empty) return;
    await getAdminStorage().bucket().file(path).delete({ ignoreNotFound: true });
  } catch (err) {
    console.error("[removeDocumentFile]", studentId, err);
  }
}
