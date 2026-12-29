export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { handleRndDocUpload } from "@/lib/upload/rndDocUpload";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";


// A consultancy project's three supporting documents (Proof of Faculty
// Share, Completion Report, Supporting Documents of Income) - uploaded while
// filling out the self-submit form, before the project record itself exists,
// so (like /api/upload/certificate) this can't tie the storage path to an
// existing document id. `kind` just picks a readable subfolder; every path
// still starts with the uploader's own uid.
const KINDS = ["faculty-share-proof", "completion-report", "income-proof"] as const;

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);

    // Reads, judges (by the file's bytes) and stores the file - lib/upload/rndDocUpload.ts. The role guard above stays here.
    return await handleRndDocUpload(request, session, { folder: "consultancy-docs", kinds: KINDS });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[upload/consultancy-doc POST]", err);
    return NextResponse.json({ error: "Unable to upload the file. Try again." }, { status: 500 });
  }
}
