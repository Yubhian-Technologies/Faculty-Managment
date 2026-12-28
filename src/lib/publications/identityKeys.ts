import { identityOf, normalizeDoi, type Identifiers } from "@/lib/publications/duplicateWarning";
import { identifiersOfStored, type StoredPublicationData } from "@/lib/publications/storedPublication";

// The two stored keys that turn "is this paper already recorded?" from a scan of the whole college into an indexed
// lookup (see .claude/rules/publication-duplicate-index.md):
//
//   identityKey  the type's identifying pair, exactly identityOf().key (JOURNAL ISSN+DOI, CONFERENCE / BOOK_CHAPTER
//                ISBN+DOI, TEXT_BOOK ISBN). Absent when the pair is incomplete - then nothing is compared, as before.
//   doiKey       the bare, lower-case DOI on its own, for the early "this DOI is already recorded" warning.
//
// Both come from the SAME normalisers the matching rules use, so a key can never drift from the rule.
// Display only / derived: nothing is ever read from them except to find the records that share a key.

export const IDENTITY_KEY_FIELD = "identityKey";
export const DOI_KEY_FIELD = "doiKey";

export interface PublicationKeys {
  identityKey: string | null;
  doiKey: string | null;
}

export function keysOfIdentifiers(ids: Identifiers): PublicationKeys {
  return { identityKey: identityOf(ids)?.key ?? null, doiKey: normalizeDoi(ids.doi) || null };
}

/** The keys of a stored publication (its `details`, or the flat fields of a bulk-imported one). */
export function keysOfStored(data: StoredPublicationData): PublicationKeys {
  return keysOfIdentifiers(identifiersOfStored(data));
}

/**
 * What a record will hold once `updates` are applied to `existing`, as far as its keys are concerned: `details` and the
 * four flat fields a bulk-imported record is identified by. (An update value that is not a plain string / object - a
 * FieldValue.delete() sentinel - is ignored, so the existing value stands.)
 */
export function mergedKeySource(existing: StoredPublicationData, updates: Record<string, unknown>): StoredPublicationData {
  const str = (field: "venueType" | "isbnIssn" | "driveLink" | "citation") =>
    typeof updates[field] === "string" ? (updates[field] as string) : existing[field];
  const details = updates.details && typeof updates.details === "object" ? (updates.details as StoredPublicationData["details"]) : existing.details;
  return { details, venueType: str("venueType"), isbnIssn: str("isbnIssn"), driveLink: str("driveLink"), citation: str("citation") };
}

/**
 * The key fields to write. On create pass nothing else: a null key is simply left out. On update pass
 * `FieldValue.delete()` as `whenMissing`, so a key that no longer applies (the pair became incomplete) is removed
 * instead of left stale.
 */
export function keyFields(keys: PublicationKeys, whenMissing?: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (keys.identityKey) out[IDENTITY_KEY_FIELD] = keys.identityKey;
  else if (whenMissing !== undefined) out[IDENTITY_KEY_FIELD] = whenMissing;
  if (keys.doiKey) out[DOI_KEY_FIELD] = keys.doiKey;
  else if (whenMissing !== undefined) out[DOI_KEY_FIELD] = whenMissing;
  return out;
}
