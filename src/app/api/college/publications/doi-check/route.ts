export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { doiWarnings, duplicateRefusal, type Identifiers } from "@/lib/publications/duplicateWarning";
import { collegePublications } from "@/lib/publications/duplicateWarningServer";

/**
 * "Is this DOI already recorded in the college?" - asked by the publication form
 * as soon as a DOI is fetched, so a repeat is known before the rest of the
 * record is typed. `excludeId` is the record being edited.
 */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    const { searchParams } = new URL(request.url);
    const doi = searchParams.get("doi")?.trim() ?? "";
    // A Text Book is identified by its ISBN alone, so no DOI is not "nothing to check".
    // Advisory only - the save judges again with a fresh read (duplicateRefusalForSave) - so this uses the server's copy of the
    // college (at most a minute old) instead of reading every publication of the college for each DOI fetched.
    const records = await collegePublications(getAdminDb(), session.collegeId, false);
    const excludeId = searchParams.get("excludeId") ?? undefined;

    // `duplicate` is what a save would be refused for: the DOI together with the
    // ISBN / ISSN of the type. Judged exactly as the save is - a pair the record
    // being edited already held is not re-judged.
    const incoming: Identifiers = {
      type: searchParams.get("type"), doi, isbnNumber: searchParams.get("isbn"), issnNumber: searchParams.get("issn"),
    };
    const previous = excludeId ? records.find((r) => r.id === excludeId)?.details : undefined;
    return NextResponse.json({
      warnings: doiWarnings(doi, records, session.uid, { excludeId }),
      duplicate: duplicateRefusal(incoming, previous, records, session.uid, { excludeId }),
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications/doi-check GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
