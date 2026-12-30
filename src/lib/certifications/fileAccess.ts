import type { CertificateRequest } from "@/types";
import { REGISTER_ROLES } from "./configured";
import type { ActingUser } from "./types";

// Who may open a certificate request's files (the issued certificate, uploads and the student's attachments).

/** The requester, the register roles, whoever it waits for, whoever acted on it, the issuer and the College Admin. */
export function maySeeRequest(req: CertificateRequest, user: ActingUser): boolean {
  return (
    !!user.onBehalfAll ||
    (REGISTER_ROLES as readonly string[]).includes(user.role) ||
    req.requesterUid === user.uid ||
    req.issuedByUid === user.uid ||
    req.pendingRecipientUids.includes(user.uid) ||
    req.history.some((h) => h.byUid === user.uid)
  );
}

/**
 * A file under certificate-attachments/{college}/{ownerUid}/: its uploader always (before submitting too); anyone else
 * only through a request of that student which holds this file and which they may see.
 */
export async function mayOpenAttachment(
  requests: FirebaseFirestore.CollectionReference, path: string, ownerUid: string, user: ActingUser,
): Promise<boolean> {
  if (ownerUid === user.uid) return true;
  const inUrl = encodeURIComponent(path); // both stored forms of an attachment link carry the path encoded
  const snap = await requests.where("requesterUid", "==", ownerUid).get();
  return snap.docs.some((d) => {
    const req = d.data() as CertificateRequest;
    return (req.attachments ?? []).some((a) => a.url.includes(inUrl)) && maySeeRequest(req, user);
  });
}
