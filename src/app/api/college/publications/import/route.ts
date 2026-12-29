export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validateImportRow } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { invalidateCollegePublications, recordedForImport } from "@/lib/publications/duplicateWarningServer";
import { addToIdentityIndex, identifiersFromFlat, indexByIdentity, publicationWarnings, type StoredPublication } from "@/lib/publications/duplicateWarning";
import { keyFields, keysOfIdentifiers } from "@/lib/publications/identityKeys";
import type { UserRole } from "@/types";

type ImportRow = {
  ownerName: string;
  citation: string;
  year: string;
  sourceTitle?: string;
  indexed?: string;
  paperLink?: string;
  scopusLink?: string;
  // Extra report columns - see ResearchPublication (src/types/core.ts).
  department?: string;
  authorPosition?: string;
  venueType?: string;
  facultyOrStudent?: string;
  impactFactor?: string;
  sjr?: string;
  quartile?: string;
  isbnIssn?: string;
};

// Case/punctuation-insensitive so "Bharathi D.V.N." and "Bharathi, D.V.N."
// both resolve to the same stored account name.
function normalizeName(s: string): string {
  return s.trim().toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ");
}

// Real exports label this column "Year" (a plain 4-digit value) or "Month &
// Year" (which in practice still only ever carries the year) - pull the
// first 4-digit run out of whichever one is present instead of assuming a
// fixed format.
function extractYear(raw: string | undefined): number | undefined {
  const m = raw?.match(/\d{4}/);
  if (!m) return undefined;
  const year = Number(m[0]);
  return year >= 1900 && year <= 2100 ? year : undefined;
}

function toLink(paperLink: string | undefined, scopusLink: string | undefined): string {
  const p = paperLink?.trim();
  if (p) return /^https?:\/\//i.test(p) ? p : `https://doi.org/${p.replace(/^doi:\s*/i, "")}`;
  if (scopusLink?.trim()) return scopusLink.trim();
  return "";
}

// "Publication Details" is one free-text citation block - e.g.
//   Kumar A.R., Rao B.S., et al., "A Deep Feature Fusion Framework for
//   Pneumonia Detection Using Chest X-Ray Images", Scientific Reports,
//   vol. 16, no. 1, 2026, doi: https://doi.org/10.1038/s41598-026-52615-3.
// Title is whatever's inside the first pair of double quotes; the author
// list is everything before that (trailing comma trimmed). Falls back to
// treating the whole citation as the title when it isn't quoted at all, so
// an oddly-formatted row still imports instead of being rejected outright.
function parseCitation(citation: string): { title: string; coAuthors: string } {
  const match = citation.match(/"([^"]+)"/);
  if (!match) return { title: citation.trim(), coAuthors: "" };
  const title = match[1].trim();
  const coAuthors = citation.slice(0, match.index).replace(/,\s*$/, "").trim();
  return { title, coAuthors };
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("R_AND_D");
    const rawBody = await readJsonBody(request);
    // 500 rows of citations are far more than one record's limit: this file is many records, saved one document each.
    const inputProblem = researchBodyProblem(rawBody, undefined, { maxBytes: 4 * 1024 * 1024 });
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as { records: ImportRow[] };

    if (!body.records || !Array.isArray(body.records) || body.records.length === 0) {
      return NextResponse.json({ error: "The file has no records to import." }, { status: 400 });
    }
    if (body.records.length > 500) {
      return NextResponse.json({ error: "A file can have at most 500 records. Split the file and import each part." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeId = session.collegeId;

    // Publications are only ever attributed to an eligible staff login
    // account - same PUBLICATION_ELIGIBLE_ROLES as the Add Publication
    // form's staff picker - never a Student/Class Leader account, even if a
    // CSV row's name happens to match one, and not to a bare FacultyMember
    // record, which may not have a login at all.
    const usersSnap = await db.collection("colleges").doc(collegeId).collection("users").get();
    const byNormalizedName = new Map<string, { uid: string; name: string; role?: UserRole }>();
    for (const doc of usersSnap.docs) {
      const data = doc.data() as { name?: string; role?: UserRole };
      if (!data.name || !data.role || !PUBLICATION_ELIGIBLE_ROLES.includes(data.role)) continue;
      const key = normalizeName(data.name);
      if (!byNormalizedName.has(key)) byNormalizedName.set(key, { uid: doc.id, name: data.name, role: data.role }); // first match wins on duplicate names
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? "R&D";
    } catch { /* best-effort */ }

    const now = new Date();
    const created: string[] = [];
    const failed: { row: number; ownerName: string; error: string }[] = [];
    const batch = new ChunkedBatch(db);
    // Publications already recorded in the college, plus each row accepted so far
    // in THIS file, so a paper repeated within one upload is caught too.
    // The college's records (or, with the stored-key lookup on, only those sharing an identity with a row of this file).
    // A row that is not a plain record of text (a null, a number where text belongs, a script link) is reported on its own line below
    // and left out here, so it can neither throw nor reach the database.
    const rowProblems = body.records.map((r) => validateImportRow(r as unknown as Json));
    const recorded: StoredPublication[] = await recordedForImport(db, collegeId, body.records.filter((_, i) => !rowProblems[i]).map((r) => identifiersFromFlat({
      venueType: r.venueType, isbnIssn: r.isbnIssn, driveLink: toLink(r.paperLink, r.scopusLink), citation: (r.citation ?? "").trim(),
    })));
    // Grouped once by identity (a HashMap): each row is judged by one lookup, not by re-reading every record for every row.
    const recordedIndex = indexByIdentity(recorded);

    for (let i = 0; i < body.records.length; i++) {
      const row = body.records[i];
      const rowNum = i + 2; // 1-indexed + header row
      if (rowProblems[i]) {
        const named = (row as { ownerName?: unknown } | null)?.ownerName;
        failed.push({ row: rowNum, ownerName: typeof named === "string" && named.trim() ? named.trim().slice(0, 200) : "-", error: rowProblems[i] as string });
        continue;
      }
      const rawOwnerName = row.ownerName?.trim() ?? "";

      if (!rawOwnerName) { failed.push({ row: rowNum, ownerName: "-", error: "SVECW-First Author is required" }); continue; }
      if (!row.citation?.trim()) { failed.push({ row: rowNum, ownerName: rawOwnerName, error: "Publication Details is required" }); continue; }

      const journalOrConference = row.sourceTitle?.trim() || "";
      if (!journalOrConference) { failed.push({ row: rowNum, ownerName: rawOwnerName, error: "Name of the Journal / Conference is required" }); continue; }

      const publicationYear = extractYear(row.year);
      if (!publicationYear) { failed.push({ row: rowNum, ownerName: rawOwnerName, error: "A valid Month & Year is required" }); continue; }

      const owner = byNormalizedName.get(normalizeName(rawOwnerName));
      if (!owner) {
        failed.push({ row: rowNum, ownerName: rawOwnerName, error: `No staff login account found matching "${rawOwnerName}" - check spelling, or set up their login first` });
        continue;
      }

      const citation = row.citation.trim();
      const { title, coAuthors } = parseCitation(citation);
      const driveLink = toLink(row.paperLink, row.scopusLink);
      const indexing = row.indexed?.trim() || "";

      // A row for a paper already recorded is skipped and reported, not imported.
      // What counts as the same paper depends on its type (duplicateWarning.ts); a
      // row whose sheet gives no type, or lacks half its pair, is not compared.
      const identity = identifiersFromFlat({ venueType: row.venueType, isbnIssn: row.isbnIssn, driveLink, citation });
      const duplicate = publicationWarnings(identity, recorded, owner.uid, { index: recordedIndex });
      if (duplicate.length > 0) { failed.push({ row: rowNum, ownerName: rawOwnerName, error: duplicate.join(" ") }); continue; }
      const accepted: StoredPublication = { id: `row-${rowNum}`, uid: owner.uid, title, ownerName: owner.name, details: identity };
      recorded.push(accepted);
      addToIdentityIndex(recordedIndex, accepted);

      const docRef = db.collection("colleges").doc(collegeId).collection("publications").doc();
      batch.set(docRef, {
        collegeId,
        uid: owner.uid,
        ownerName: owner.name,
        ownerRole: owner.role,
        title,
        coAuthors,
        citation,
        journalOrConference,
        publicationYear,
        ...(indexing ? { indexing } : {}),
        ...(driveLink ? { driveLink } : {}),
        ...(row.department?.trim() ? { department: row.department.trim() } : {}),
        ...(row.authorPosition?.trim() ? { authorPosition: row.authorPosition.trim() } : {}),
        ...(row.venueType?.trim() ? { venueType: row.venueType.trim() } : {}),
        ...(row.facultyOrStudent?.trim() ? { facultyOrStudent: row.facultyOrStudent.trim() } : {}),
        ...(row.impactFactor?.trim() ? { impactFactor: row.impactFactor.trim() } : {}),
        ...(row.sjr?.trim() ? { sjr: row.sjr.trim() } : {}),
        ...(row.quartile?.trim() ? { quartile: row.quartile.trim() } : {}),
        ...(row.isbnIssn?.trim() ? { isbnIssn: row.isbnIssn.trim() } : {}),
        // identityKey / doiKey: what the duplicate lookup finds this record by (lib/publications/identityKeys.ts).
        ...keyFields(keysOfIdentifiers(identity)),
        addedBy: session.uid,
        addedByName,
        createdAt: now,
        updatedAt: now,
      });

      created.push(rawOwnerName);
    }

    await batch.commit();
    invalidateCollegePublications(collegeId);

    return NextResponse.json({ created: created.length, failed, warnings: [] }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications/import POST]", err);
    const detail = process.env.NODE_ENV !== "production" ? `: ${err instanceof Error ? err.message : String(err)}` : "";
    return NextResponse.json({ error: `Internal error${detail}` }, { status: 500 });
  }
}
