export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { actingUser, authenticate, failure, ANY_CERTIFICATE_ACTOR_ROLE } from "@/lib/certifications/http";
import { REGISTER_ROLES } from "@/lib/certifications/configured";
import { CERTIFICATE_REQUESTS_COL } from "@/lib/certifications/transitions";
import { CertificationError } from "@/lib/certifications/types";
import type { CertificateRequest } from "@/types";

export async function GET(request: Request) {
  try {
    const session = await authenticate(...ANY_CERTIFICATE_ACTOR_ROLE);
    const rawPath = new URL(request.url).searchParams.get("path") ?? "";
    if (!rawPath || rawPath.includes("..") || rawPath.startsWith("/")) {
      throw new CertificationError("INVALID", "Invalid file path", 400);
    }

    const parts = rawPath.split("/");
    const [folder, collegeId, ownerOrReqId] = parts;
    if (collegeId !== session.collegeId || !ownerOrReqId) {
      throw new CertificationError("NOT_FOUND", "File not found", 404);
    }

    const db = getAdminDb();
    const user = await actingUser(db, session);

    if (folder === "certificate-signatures") {
      // Any authenticated member of the college may view signature images in previews/certificates.
    } else if (folder === "certificate-attachments") {
      const isStaff = user.role !== "STUDENT" || user.onBehalfAll;
      if (!isStaff && ownerOrReqId !== user.uid) {
        throw new CertificationError("NOT_FOUND", "File not found", 404);
      }
    } else if (folder === "certificate-uploads" || folder === "certificates") {
      const snap = await CERTIFICATE_REQUESTS_COL(db, session.collegeId).doc(ownerOrReqId).get();
      if (!snap.exists) throw new CertificationError("NOT_FOUND", "File not found", 404);
      const req = snap.data() as CertificateRequest;
      const isRegister = (REGISTER_ROLES as readonly string[]).includes(user.role);
      const allowed =
        user.onBehalfAll ||
        isRegister ||
        req.requesterUid === user.uid ||
        req.issuedByUid === user.uid ||
        req.pendingRecipientUids.includes(user.uid) ||
        req.history.some((h) => h.byUid === user.uid);
      if (!allowed) throw new CertificationError("NOT_FOUND", "File not found", 404);
    } else {
      throw new CertificationError("NOT_FOUND", "File not found", 404);
    }

    const bucket = getAdminStorage().bucket();
    const file = bucket.file(rawPath);
    const [exists] = await file.exists();
    if (!exists) throw new CertificationError("NOT_FOUND", "File not found", 404);

    const [meta] = await file.getMetadata();
    const [buf] = await file.download();
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": meta.contentType || "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return failure(err, "college/certificates/file GET");
  }
}
