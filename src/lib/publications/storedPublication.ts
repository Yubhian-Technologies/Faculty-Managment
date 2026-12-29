import type { PublicationDetails } from "@/types";
import { identifiersFromFlat, type Identifiers, type StoredPublication } from "@/lib/publications/duplicateWarning";

// One publication document, reduced to what the duplicate check reads. Shared by the full scan
// (duplicateWarningServer.collegePublications) and the key lookup (duplicateLookup), so both judge
// exactly the same shape and a record can never be read one way by one and another way by the other.

/** The fields of a stored publication document that the duplicate check, and the stored keys, depend on. */
export interface StoredPublicationData {
  uid?: string;
  title?: string;
  ownerName?: string;
  status?: string;
  internalAuthorUids?: string[];
  details?: PublicationDetails;
  // Flat fields: what a bulk-imported record (no `details`) holds instead.
  venueType?: string;
  isbnIssn?: string;
  driveLink?: string;
  citation?: string;
}

/** The identifying fields of a stored record: from `details`, else read from its flat (bulk-import) fields. */
export function identifiersOfStored(data: StoredPublicationData): Identifiers {
  return data.details
    ? { type: data.details.type, doi: data.details.doi, isbnNumber: data.details.isbnNumber, issnNumber: data.details.issnNumber }
    : identifiersFromFlat(data);
}

/**
 * The record as the duplicate check sees it, or null for a REJECTED record: R&D turned it down, so it is not
 * "already recorded" and the person it was rejected for (or a colleague) may submit the paper again.
 */
export function storedFromDoc(id: string, data: StoredPublicationData): StoredPublication | null {
  if (data.status === "REJECTED") return null;
  return {
    id,
    uid: data.uid,
    title: data.title ?? data.details?.title,
    ownerName: data.ownerName,
    internalAuthorUids: data.internalAuthorUids,
    details: identifiersOfStored(data),
  };
}
