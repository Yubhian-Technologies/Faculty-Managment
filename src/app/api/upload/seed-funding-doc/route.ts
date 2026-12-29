export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { handleRndDocUpload } from "@/lib/upload/rndDocUpload";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";


// Progress Report / Utilization Certificate / a published paper / a patent's
// filed-published-granted proof - uploaded while filling out the self-submit
// form, before the seed-funding project record exists, same pattern as
// /api/upload/consultancy-doc.
const KINDS = ["progress-report", "utilization-certificate", "paper", "patent-proof"] as const;

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);

    // Reads, judges (by the file's bytes) and stores the file - lib/upload/rndDocUpload.ts. The role guard above stays here.
    return await handleRndDocUpload(request, session, { folder: "seed-funding-docs", kinds: KINDS });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[upload/seed-funding-doc POST]", err);
    return NextResponse.json({ error: "Unable to upload the file. Try again." }, { status: 500 });
  }
}
