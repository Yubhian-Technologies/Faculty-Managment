import type { Firestore } from "firebase-admin/firestore";
import type { PublicationDetails } from "@/types";
import { identityOf, publicationWarnings, repeatWarningsByRecord, type StoredPublication } from "@/lib/publications/duplicateWarning";

/**
 * Every publication of one college, reduced to what the repeat warning reads.
 *
 * The warning is college-wide (the same paper on anyone's profile), so it
 * needs the whole collection. Lists read it through a 60 s cache per server
 * instance - the same window the dashboards use - so opening a profile does
 * not re-read the college each time; a save reads it fresh, so the record
 * just entered elsewhere is never missed.
 */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; records: StoredPublication[] }>();

async function collegePublications(db: Firestore, collegeId: string, fresh = false): Promise<StoredPublication[]> {
  const hit = cache.get(collegeId);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.records;
  const snap = await db.collection("colleges").doc(collegeId).collection("publications").get();
  const records: StoredPublication[] = snap.docs.map((d) => {
    const data = d.data() as {
      uid?: string; title?: string; ownerName?: string; internalAuthorUids?: string[]; details?: PublicationDetails;
    };
    return {
      id: d.id,
      uid: data.uid,
      title: data.title ?? data.details?.title,
      ownerName: data.ownerName,
      internalAuthorUids: data.internalAuthorUids,
      details: data.details
        ? { type: data.details.type, doi: data.details.doi, isbnNumber: data.details.isbnNumber, issnNumber: data.details.issnNumber }
        : null,
    };
  });
  cache.set(collegeId, { at: Date.now(), records });
  return records;
}

/**
 * Warnings to hand back with a successful save - never a reason to refuse one.
 *
 * Best effort by design: if the lookup fails, the save still reports success
 * with no warning rather than failing over a courtesy message.
 */
export async function duplicateWarningsForSave(
  db: Firestore,
  collegeId: string,
  uid: string,
  details: PublicationDetails | undefined,
  opts: { excludeId?: string } = {}
): Promise<string[]> {
  if (!details) return [];
  const { type, doi, isbnNumber, issnNumber } = details;
  // No complete identifying pair for its type: nothing to compare, so no read.
  if (!identityOf({ type, doi, isbnNumber, issnNumber })) return [];
  try {
    const college = await collegePublications(db, collegeId, true);
    return publicationWarnings({ type, doi, isbnNumber, issnNumber }, college, uid, opts);
  } catch (err) {
    console.error("[publications duplicate warning]", err);
    return [];
  }
}

/**
 * The listed records with `repeatWarnings` added where one applies - so
 * duplicates stored before any warning existed show up too, in every college.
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
