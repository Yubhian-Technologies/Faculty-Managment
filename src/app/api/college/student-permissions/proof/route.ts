export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { ApprovalError } from "@/lib/approvals";
import { actingUser, authenticate, failure } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";
import { COLLEGE_VIEW_ROLES } from "@/lib/studentPermissions/roles";
import { proofObjectForDraft, proofObjectForRequest, type ProofObject } from "@/lib/studentPermissions/proofAccess";
import { ownProofBucket } from "@/lib/studentPermissions/rules";
import type { ProofKind } from "@/lib/studentPermissions/proofLink";

// GET ?id=<request>&kind=proof|after&i=<n>   a document of a request the caller may see
// GET ?file=<link>                           a file the caller uploaded and has not submitted yet
// Proofs are private files (medical certificates, offer letters): nothing is served from a permanent public link. This route
// checks who is asking and sends them to a link that stops working after a few minutes.
const LINK_LIFETIME_MS = 5 * 60_000;

export async function GET(request: Request) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE, ...COLLEGE_VIEW_ROLES);
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const url = new URL(request.url);

    let target: ProofObject;
    const file = url.searchParams.get("file");
    if (file) {
      target = proofObjectForDraft(user, file);
    } else {
      const id = url.searchParams.get("id");
      const kind = url.searchParams.get("kind");
      const index = Number(url.searchParams.get("i"));
      if (!id || (kind !== "proof" && kind !== "after") || !Number.isInteger(index)) throw new ApprovalError("INVALID", "Choose a document to open.", 400);
      target = await proofObjectForRequest(db, user, id, kind as ProofKind, index);
    }

    // Only this project's own bucket is ever signed for: a link into any other bucket is not ours to open.
    const own = ownProofBucket();
    if (own && target.bucket !== own) throw new ApprovalError("NOT_FOUND", "Document not found. It may have been deleted.", 404);

    const [signed] = await getAdminStorage().bucket(target.bucket).file(target.object).getSignedUrl({
      version: "v4", action: "read", expires: Date.now() + LINK_LIFETIME_MS, responseDisposition: "inline",
    });
    const res = NextResponse.redirect(signed, 302);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    return failure(err, "college/student-permissions/proof GET");
  }
}
