import type { Firestore } from "firebase-admin/firestore";
import type { PublicationDetails } from "@/types";
import {
  doiWarnings, duplicateRefusal, identityOf, normalizeDoi, publicationWarnings, repeatWarningsByRecord,
  type Identifiers, type StoredPublication,
} from "@/lib/publications/duplicateWarning";
import { storedFromDoc, type StoredPublicationData } from "@/lib/publications/storedPublication";
import { keyLookupMode, recordsByDoiKey, recordsByIdentityKeys, storedPublicationById, type KeyLookupMode } from "@/lib/publications/duplicateLookup";

/**
 * Every publication of one college, reduced to what the duplicate check reads.
 *
 * The check is college-wide (the same paper on anyone's profile), so by default it needs
 * the whole collection. Lists read it through a 60 s cache per server instance
 * - the window the dashboards use - so opening a profile does not re-read the
 * college each time; a save reads it fresh, so a record entered a moment ago
 * elsewhere is never missed.
 *
 * A REJECTED record is left out: R&D turned it down, so it is not "already
 * recorded", and the person it was rejected for (or a colleague) may submit
 * the paper again.
 *
 * With PUBLICATIONS_KEY_LOOKUP=on the checks below ask for only the records that share a stored key
 * (identityKey / doiKey, lib/publications/identityKeys.ts) instead - see duplicateLookup.ts. "off" (the default) is
 * the behaviour described above; "shadow" runs both and logs any difference.
 */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; records: StoredPublication[] }>();

export async function collegePublications(db: Firestore, collegeId: string, fresh = false): Promise<StoredPublication[]> {
  const hit = cache.get(collegeId);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.records;
  const snap = await db.collection("colleges").doc(collegeId).collection("publications").get();
  const records: StoredPublication[] = [];
  for (const d of snap.docs) {
    const rec = storedFromDoc(d.id, d.data() as StoredPublicationData);
    if (rec) records.push(rec);
  }
  cache.set(collegeId, { at: Date.now(), records });
  return records;
}

/** Forget this instance's copy after a write here, so the next list on this instance sees the change at once. */
export function invalidateCollegePublications(collegeId: string): void {
  cache.delete(collegeId);
}

const KEYED_FAILED = Symbol("keyed lookup failed");

/** JSON with object keys in a fixed order, so two equal answers compare equal however they were built. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
    : v));
}

/**
 * Runs the check the way the mode says. In "shadow" the whole-college answer is returned and the keyed one is only
 * compared to it (a difference, or a failure of the keyed lookup, is logged - never shown to anyone).
 */
async function decide<T>(
  mode: KeyLookupMode, label: string, scan: (fresh: boolean) => Promise<T>, keyed: () => Promise<T>,
): Promise<T> {
  if (mode === "off") return scan(false);
  if (mode === "on") return keyed();
  const [a, b] = await Promise.all([scan(false), keyed().catch((err) => { console.error(`[publications key-lookup shadow] ${label} failed`, err); return KEYED_FAILED; })]);
  if (b !== KEYED_FAILED && canonical(a) !== canonical(b)) {
    // The scan may have used this instance's copy (up to 60 s old) while the keyed read is live, so a record saved a
    // moment ago looks like a difference. Only a difference that survives a fresh scan is a real one, and logged.
    const fresh = await scan(true).catch(() => KEYED_FAILED);
    if (fresh !== KEYED_FAILED && canonical(fresh) !== canonical(b)) {
      console.warn(`[publications key-lookup mismatch] ${label}`, JSON.stringify({ scan: fresh, keyed: b }));
    }
  }
  return a;
}

/** Records by id ascending - the order a whole-collection read returns them, so the wording of a warning never depends on the path. */
const byId = (a: StoredPublication, b: StoredPublication) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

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
  const identity = details ? identityOf(details) : null;
  if (!details || !identity) return null;
  try {
    return await decide(
      keyLookupMode(), "save refusal",
      async () => duplicateRefusal(details, previous, await collegePublications(db, collegeId, true), uid, opts), // always fresh
      async () => duplicateRefusal(details, previous, (await recordsByIdentityKeys(db, collegeId, [identity.key])).sort(byId), uid, opts),
    );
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
  const identity = details ? identityOf(details) : null;
  if (!details || !identity) return [];
  try {
    return await decide(
      keyLookupMode(), "save warnings",
      async () => publicationWarnings(details, await collegePublications(db, collegeId, true), uid, opts),
      async () => publicationWarnings(details, (await recordsByIdentityKeys(db, collegeId, [identity.key])).sort(byId), uid, opts),
    );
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
  db: Firestore, collegeId: string, records: T[], preloaded?: StoredPublication[],
): Promise<T[]> {
  if (records.length === 0) return records;
  try {
    const ids = new Set(records.map((r) => String(r.id))); // a HashSet: is this record one of the listed ones?
    // The caller has just read the whole college (the "all verified" view): judge from that copy, no other read, in every mode.
    const warnings = preloaded ? Object.fromEntries(repeatWarningsByRecord(preloaded, undefined, preloaded.filter((r) => ids.has(r.id)))) : await decide(
      keyLookupMode(), "list warnings",
      async (fresh) => {
        const college = await collegePublications(db, collegeId, fresh);
        return Object.fromEntries(repeatWarningsByRecord(college, undefined, college.filter((r) => ids.has(r.id))));
      },
      async () => {
        // The listed records as the check sees them, then only the records sharing one of their keys.
        const judged = records
          .map((r) => storedFromDoc(String(r.id), r as unknown as StoredPublicationData))
          .filter((r): r is StoredPublication => r !== null);
        const keys = judged.map((r) => identityOf(r.details ?? {})?.key).filter((k): k is string => !!k);
        const college = new Map((await recordsByIdentityKeys(db, collegeId, keys)).map((r) => [r.id, r]));
        for (const r of judged) if (!college.has(r.id)) college.set(r.id, r);
        const all = [...college.values()].sort(byId);
        return Object.fromEntries(repeatWarningsByRecord(all, undefined, all.filter((r) => ids.has(r.id))));
      },
    );
    if (Object.keys(warnings).length === 0) return records;
    return records.map((r) => {
      const w = warnings[String(r.id)];
      return w ? { ...r, repeatWarnings: w } : r;
    });
  } catch (err) {
    console.error("[publications repeat warnings]", err);
    return records;
  }
}

/**
 * "Is this DOI already recorded in the college?" - the early answer the publication form asks for as soon as a DOI is
 * fetched. Advisory only (the save judges again with a fresh read), so by default it may use the instance's cached copy
 * of the college. `excludeId` is the record being edited.
 */
export async function publicationDoiCheck(
  db: Firestore, collegeId: string, uid: string,
  q: { doi: string; type?: string | null; isbn?: string | null; issn?: string | null; excludeId?: string },
): Promise<{ warnings: string[]; duplicate: string | null }> {
  const incoming: Identifiers = { type: q.type ?? null, doi: q.doi, isbnNumber: q.isbn ?? null, issnNumber: q.issn ?? null };
  const mode = keyLookupMode();
  const opts = { excludeId: q.excludeId };
  return decide(
    mode, "doi check",
    async (fresh) => {
      // In shadow the comparison must be like for like, so the whole-college read is fresh there only.
      const records = await collegePublications(db, collegeId, fresh || mode === "shadow");
      const previous = q.excludeId ? records.find((r) => r.id === q.excludeId)?.details : undefined;
      return { warnings: doiWarnings(q.doi, records, uid, opts), duplicate: duplicateRefusal(incoming, previous, records, uid, opts) };
    },
    async () => {
      const identity = identityOf(incoming);
      const doiKey = normalizeDoi(q.doi);
      const [byDoi, byIdentity, prev] = await Promise.all([
        doiKey ? recordsByDoiKey(db, collegeId, doiKey) : Promise.resolve([] as StoredPublication[]),
        identity ? recordsByIdentityKeys(db, collegeId, [identity.key]) : Promise.resolve([] as StoredPublication[]),
        q.excludeId ? storedPublicationById(db, collegeId, q.excludeId) : Promise.resolve(null),
      ]);
      return {
        warnings: doiWarnings(q.doi, byDoi.sort(byId), uid, opts),
        duplicate: duplicateRefusal(incoming, prev?.details, byIdentity.sort(byId), uid, opts),
      };
    },
  );
}

/**
 * The records a bulk import must compare its rows against. By default the whole college; with the key lookup on, only
 * the records that share an identity with one of the file's rows (`identities` = what each row would store).
 */
export async function recordedForImport(db: Firestore, collegeId: string, identities: Identifiers[]): Promise<StoredPublication[]> {
  if (keyLookupMode() !== "on") return collegePublications(db, collegeId, true);
  const keys = new Set<string>(); // a HashSet: each distinct identity is asked for once
  for (const ids of identities) { const k = identityOf(ids)?.key; if (k) keys.add(k); }
  return (await recordsByIdentityKeys(db, collegeId, [...keys])).sort(byId);
}
