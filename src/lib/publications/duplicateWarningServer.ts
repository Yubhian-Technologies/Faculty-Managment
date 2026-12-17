import type { Firestore } from "firebase-admin/firestore";
import type { PublicationDetails } from "@/types";
import {
  duplicateRefusal, identifiersFromFlat, identityOf, publicationWarnings, repeatWarningsByRecord,
  type Identifiers, type StoredPublication,
} from "@/lib/publications/duplicateWarning";

/**
 * Every publication of one college, reduced to what the duplicate check reads.
 *
 * The check is college-wide (the same paper on anyone's profile), so it needs
 * the whole collection. Lists read it through a 60 s cache per server instance
 * - the window the dashboards use - so opening a profile does not re-read the
 * college each time; a save reads it fresh, so a record entered a moment ago
 * elsewhere is never missed.
 *
 * A REJECTED record is left out: R&D turned it down, so it is not "already
 * recorded", and the person it was rejected for (or a colleague) may submit
 * the paper again.
 */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; records: StoredPublication[] }>();

export async function collegePublications(db: Firestore, collegeId: string, fresh = false): Promise<StoredPublication[]> {
  const hit = cache.get(collegeId);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.records;
  const snap = await db.collection("colleges").doc(collegeId).collection("publications").get();
  const records: StoredPublication[] = [];
  for (const d of snap.docs) {
    const data = d.data() as {
      uid?: string; title?: string; ownerName?: string; status?: string; internalAuthorUids?: string[];
      details?: PublicationDetails; venueType?: string; isbnIssn?: string; driveLink?: string; citation?: string;
    };
    if (data.status === "REJECTED") continue;
    records.push({
      id: d.id,
      uid: data.uid,
      title: data.title ?? data.details?.title,
      ownerName: data.ownerName,
      internalAuthorUids: data.internalAuthorUids,
      // A bulk-imported record has no `details`; read its flat fields instead.
      details: data.details
        ? { type: data.details.type, doi: data.details.doi, isbnNumber: data.details.isbnNumber, issnNumber: data.details.issnNumber }
        : identifiersFromFlat(data),
    });
  }
  cache.set(collegeId, { at: Date.now(), records });
  return records;
}

/**
 * The reason a save must be refused because it duplicates a publication already
 * recorded in the college, or null when it may go ahead.
 *
 * `previous` is what the record held before this save (an edit): an identity
 * it already had is never re-judged. Fails OPEN - if the lookup itself fails
 * the save is allowed (and logged) rather than blocking someone over a read
 * error.
 */
export async function duplicateRefusalForSave(
  db: Firestore,
  collegeId: string,
  uid: string,
  details: Identifiers | undefined,
  previous: Identifiers | null | undefined,
  opts: { excludeId?: string } = {}
): Promise<string | null> {
  // No complete identifying pair for its type: nothing to compare, so no read.
  if (!details || !identityOf(details)) return null;
  try {
    return duplicateRefusal(details, previous, await collegePublications(db, collegeId, true), uid, opts);
  } catch (err) {
    console.error("[publications duplicate refusal]", err);
    return null;
  }
}

/**
 * Warnings for a save that was NOT refused - an edit whose pair is unchanged
 * from a record that was already a duplicate. Best effort, never a reason to
 * fail the save.
 */
export async function duplicateWarningsForSave(
  db: Firestore,
  collegeId: string,
  uid: string,
  details: PublicationDetails | undefined,
  opts: { excludeId?: string } = {}
): Promise<string[]> {
  if (!details || !identityOf(details)) return [];
  try {
    return publicationWarnings(details, await collegePublications(db, collegeId, true), uid, opts);
  } catch (err) {
    console.error("[publications duplicate warning]", err);
    return [];
  }
}

/**
 * The listed records with `repeatWarnings` added where one applies - so
 * duplicates stored before any check existed show up too, in every college.
 * Each record is judged on its own submitter's profile. Best effort: on a
 * failed lookup the list is returned exactly as it was.
 */
export async function withRepeatWarnings<T extends { id?: unknown }>(
  db: Firestore, collegeId: string, records: T[]
): Promise<T[]> {
  if (records.length === 0) return records;
  try {
    const college = await collegePublications(db, collegeId);
    const ids = new Set(records.map((r) => String(r.id)));
    const warnings = repeatWarningsByRecord(college, undefined, college.filter((r) => ids.has(r.id)));
    if (warnings.size === 0) return records;
    return records.map((r) => {
      const w = warnings.get(String(r.id));
      return w ? { ...r, repeatWarnings: w } : r;
    });
  } catch (err) {
    console.error("[publications repeat warnings]", err);
    return records;
  }
}
