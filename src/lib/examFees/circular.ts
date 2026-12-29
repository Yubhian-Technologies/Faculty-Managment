import { randomUUID } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import { getAdminStorage } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import type { ExamFeeCircular } from "@/types/examFees";
import { PaymentError } from "@/lib/payments/server";
import { notificationsCol } from "./refs";

// The printed circular (PDF) attached to an exam fee notification: the Exam Cell uploads it on the notification's
// page, its students open it from Exam Fees ("View Circular"). Only a real PDF (the bytes start %PDF-), at most 10 MB.
// Replacing or removing it deletes the old file. Draft, released or closed: it can change any time.

export const MAX_CIRCULAR_BYTES = 10 * 1024 * 1024;

/** Why this upload can't be taken, or null. */
export function circularFileError(bytes: Uint8Array, name: string): string | null {
  if (!bytes.byteLength) return "Select a PDF file to upload.";
  if (bytes.byteLength > MAX_CIRCULAR_BYTES) return "The file is larger than 10 MB. Upload a smaller file.";
  const head = String.fromCharCode(...bytes.slice(0, 5));
  if (head !== "%PDF-") return `${name || "This file"} is not a PDF. Upload the circular as a PDF.`;
  return null;
}

const cleanName = (name: string) => (name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "circular.pdf").slice(0, 120);

async function removeFile(path: string | undefined) {
  if (!path) return;
  try { await getAdminStorage().bucket().file(path).delete({ ignoreNotFound: true }); } catch (err) { console.warn("[examFees] circular delete", err); }
}

export async function attachCircular(db: Firestore, c: string, id: string, file: { bytes: Uint8Array; name: string }, actor: { uid: string; name: string }): Promise<ExamFeeCircular> {
  const bad = circularFileError(file.bytes, file.name);
  if (bad) throw new PaymentError(bad);
  const ref = notificationsCol(db, c).doc(id);
  if (!(await ref.get()).exists) throw new PaymentError("Notification not found. It may have been deleted.", 404);
  const token = randomUUID();
  const path = `colleges/${c}/examFeeCirculars/${id}/${randomUUID()}.pdf`;
  const bucket = getAdminStorage().bucket();
  await bucket.file(path).save(Buffer.from(file.bytes), { metadata: { contentType: "application/pdf", metadata: { firebaseStorageDownloadTokens: token } }, resumable: false });
  const circular: ExamFeeCircular = {
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
    path, name: cleanName(file.name), size: file.bytes.byteLength, uploadedAt: new Date().toISOString(), uploadedByName: actor.name,
  };
  const old = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new PaymentError("Notification not found. It may have been deleted.", 404);
    const prev = (snap.get("circular") as ExamFeeCircular | null | undefined) ?? null;
    tx.update(ref, { circular, updatedAt: circular.uploadedAt });
    return prev;
  }).catch(async (err) => { await removeFile(path); throw err; });
  await removeFile(old?.path);
  await writeAuditLogSafe(db, c, { action: "EXAM_FEE_CIRCULAR_ATTACHED", performedBy: actor.uid, performedByName: actor.name, targetId: id, details: { name: circular.name, replaced: !!old } });
  return circular;
}

export async function removeCircular(db: Firestore, c: string, id: string, actor: { uid: string; name: string }): Promise<void> {
  const ref = notificationsCol(db, c).doc(id);
  const old = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new PaymentError("Notification not found. It may have been deleted.", 404);
    const prev = (snap.get("circular") as ExamFeeCircular | null | undefined) ?? null;
    tx.update(ref, { circular: null, updatedAt: new Date().toISOString() });
    return prev;
  });
  await removeFile(old?.path);
  if (old) await writeAuditLogSafe(db, c, { action: "EXAM_FEE_CIRCULAR_REMOVED", performedBy: actor.uid, performedByName: actor.name, targetId: id, details: { name: old.name } });
}
